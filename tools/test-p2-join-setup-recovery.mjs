/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";

import {
  OWNERSHIP,
  actorDirectoryHelp,
  announceCreatedOwnership,
  announceNewOwnership,
  handlePlayerReady,
  renderFirstJoinChatNotice,
  resetOwnershipAnnouncements
} from "../module/apps/character-ownership.mjs";
import { openAgentChooser, pickPreferredAgent } from "../module/apps/keybindings.mjs";
import {
  applyStartingPlan,
  buildStartingPlanPatch,
  hasBuildEdits,
  summarizeStartingPlan
} from "../module/rules/starting-plans.mjs";
import { SaveFeedback } from "../module/sheets/save-feedback.mjs";
import { Refusal } from "../module/error-notices.mjs";

function makeMiniDom() {
  class Node {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.textContent = "";
      this.listeners = new Map();
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    append(...nodes) {
      for (const n of nodes) {
        n.parentElement = this;
        this.children.push(n);
      }
    }
    prepend(node) {
      node.parentElement = this;
      this.children.unshift(node);
    }
    after(node) {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      node.parentElement = this.parentElement;
      this.parentElement.children.splice(idx + 1, 0, node);
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener(type, fn, opts) {
      const capture = opts === true || opts?.capture === true;
      const bucket = capture ? `${type}:capture` : type;
      if (!this.listeners.has(bucket)) this.listeners.set(bucket, []);
      this.listeners.get(bucket).push(fn);
    }
    dispatch(type, event = {}) {
      const ev = { target: this, ...event };
      const chain = [];
      let cur = this;
      while (cur) {
        chain.push(cur);
        cur = cur.parentElement;
      }
      for (const node of [...chain].reverse()) {
        for (const fn of node.listeners.get(`${type}:capture`) ?? []) fn(ev);
      }
      for (const node of chain) {
        for (const fn of node.listeners.get(type) ?? []) fn(ev);
      }
    }
    matches(selector) {
      return selector.split(",").some(part => {
        const s = part.trim();
        if (s === "#chat .chat-log") {
          return this.className.split(/\s+/).includes("chat-log") && Boolean(this.closest("#chat"));
        }
        if (s.startsWith(".")) return this.className.split(/\s+/).includes(s.slice(1));
        if (s.startsWith("#")) return this.attributes.get("id") === s.slice(1);
        if (s === '[data-sc2-first-join="true"]') return this.dataset.sc2FirstJoin === "true";
        if (s.startsWith("[data-sc2-owned-notice=")) {
          const val = s.slice(24, -2);
          return this.dataset.sc2OwnedNotice === val;
        }
        if (s === "[data-entry-id]") return Boolean(this.dataset.entryId);
        if (s === "[data-document-id]") return Boolean(this.dataset.documentId);
        if (s === "input[name]") return this.tagName === "INPUT" && this.attributes.has("name");
        if (s.startsWith('[name="') && s.endsWith('"]')) return this.attributes.get("name") === s.slice(7, -2);
        return this.tagName === s.toUpperCase();
      });
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    focus() {
      this.focused = true;
    }
  }
  const doc = {
    createElement(tag) {
      const n = new Node(tag);
      n.ownerDocument = doc;
      return n;
    },
    root: null,
    querySelector(sel) {
      return this.root?.querySelector(sel) ?? null;
    },
    querySelectorAll(sel) {
      return this.root?.querySelectorAll(sel) ?? [];
    }
  };
  doc.root = doc.createElement("div");
  return doc;
}

test("first-join handlePlayerReady opens sole/assigned agent, opens chooser for 2+, or renders deduplicated local chat notice", () => {
  const doc = makeMiniDom();
  const notifWrap = doc.createElement("div");
  notifWrap.setAttribute("id", "chat-notifications");
  const notifLog = doc.createElement("ol");
  notifLog.className = "chat-log";
  notifWrap.append(notifLog);
  const chatTab = doc.createElement("section");
  chatTab.setAttribute("id", "chat");
  const chatLog = doc.createElement("ol");
  chatLog.className = "chat-log";
  chatTab.append(chatLog);
  doc.root.append(notifWrap, chatTab);

  const player = { id: "u1", name: "Alice", isGM: false, can: () => false };
  const a1 = { id: "a1", uuid: "Actor.a1", name: "Nadia", type: "agent", isOwner: true };
  const a2 = { id: "a2", uuid: "Actor.a2", name: "Tomas", type: "agent", isOwner: true };
  const other = { id: "a3", uuid: "Actor.a3", name: "Other", type: "agent", isOwner: false };

  // 0 owned agents -> deduplicated local orientation notice in #chat .chat-log (not #chat-notifications).
  assert.equal(handlePlayerReady({ user: player, actors: [other], autoOpen: true, doc }), "notice");
  assert.equal(notifLog.children.length, 0);
  assert.equal(chatLog.children.length, 1);
  assert.equal(renderFirstJoinChatNotice({ user: player, doc }), false);
  assert.equal(chatLog.children.length, 1);

  // Sole owned agent -> auto-opens.
  const opened = [];
  assert.equal(
    handlePlayerReady({ user: player, actors: [a1, other], autoOpen: true, doc, openSheet: a => opened.push(a.id) }),
    "opened"
  );
  assert.deepEqual(opened, ["a1"]);

  // Opt-out setting respected.
  assert.equal(
    handlePlayerReady({ user: player, actors: [a1], autoOpen: false, doc, openSheet: a => opened.push(a.id) }),
    "opted-out"
  );
  assert.deepEqual(opened, ["a1"]);

  // 2+ owned agents with no user.character -> opens chooser.
  let chooserCalls = 0;
  assert.equal(
    handlePlayerReady({
      user: player,
      actors: [a1, a2],
      autoOpen: true,
      doc,
      openChooser: () => chooserCalls++
    }),
    "chooser"
  );
  assert.equal(chooserCalls, 1);

  // Assigned user.character wins over 2+ owned agents, and seeds announcedOwnershipIds so non-diffed updates don't re-announce.
  const assignedPlayer = { ...player, character: a2 };
  assert.equal(
    handlePlayerReady({
      user: assignedPlayer,
      actors: [a1, a2],
      autoOpen: true,
      doc,
      openSheet: a => opened.push(a.id)
    }),
    "opened"
  );
  assert.deepEqual(opened, ["a1", "a2"]);
  const prevGame = globalThis.game;
  globalThis.game = { user: assignedPlayer };
  try {
    assert.equal(announceNewOwnership(a1, { ownership: { u1: OWNERSHIP.OWNER } }, {}, "gm1"), false);
  } finally {
    globalThis.game = prevGame;
    resetOwnershipAnnouncements();
  }
});

test("ownership handoff covers updateActor and createActor deduplicated per actor and tags owned directory rows", () => {
  resetOwnershipAnnouncements();
  const prevGame = globalThis.game;
  const prevUi = globalThis.ui;
  const toasts = [];
  globalThis.ui = { notifications: { info: msg => toasts.push(msg) } };
  const player = { id: "u1", name: "Alice", isGM: false, can: () => false };
  globalThis.game = { user: player, settings: { get: () => true } };

  try {
    const actor = { id: "a1", uuid: "Actor.a1", name: "Nadia", type: "agent", isOwner: true };
    const opened = [];
    // createActor handoff from GC (newAgentForPlayer) fires once.
    assert.equal(
      announceCreatedOwnership(actor, {}, "gm1", { autoOpen: true, openSheet: a => opened.push(a.id) }),
      true
    );
    // Subsequent updateActor for the same actor is deduplicated.
    assert.equal(
      announceNewOwnership(actor, { ownership: { u1: OWNERSHIP.OWNER } }, {}, "gm1", {
        autoOpen: true,
        openSheet: a => opened.push(a.id)
      }),
      false
    );
    assert.deepEqual(opened, ["a1"]);
    assert.equal(toasts.length, 1);

    // Revoking ownership clears session dedupe so re-assigning announces again (with clickable chat link when autoOpen is false).
    const chatDoc = makeMiniDom();
    const chatLog = chatDoc.createElement("ol");
    chatLog.setAttribute("id", "chat-log");
    chatDoc.root.append(chatLog);
    assert.equal(announceNewOwnership(actor, { ownership: { u1: OWNERSHIP.OBSERVER } }, {}, "gm1"), false);
    assert.equal(
      announceNewOwnership(actor, { ownership: { u1: OWNERSHIP.OWNER } }, {}, "gm1", {
        autoOpen: false,
        doc: chatDoc,
        openSheet: a => opened.push(a.id)
      }),
      true
    );
    // Revoking via Foundry's "-=<userId>" deletion key also clears dedupe and removes the stale chat notice.
    assert.equal(announceNewOwnership(actor, { ownership: { "-=u1": null } }, {}, "gm1", { doc: chatDoc }), false);
    assert.equal(chatLog.children.length, 0);
    assert.equal(
      announceNewOwnership(actor, { ownership: { u1: OWNERSHIP.OWNER } }, {}, "gm1", {
        autoOpen: false,
        doc: chatDoc,
        openSheet: a => opened.push(a.id)
      }),
      true
    );
    assert.equal(chatLog.children.length, 1);

    // Player-created agent seeds dedupe so a later GC updateActor with full ownership map does not spuriously re-announce.
    const selfCreated = { id: "aSelf", uuid: "Actor.aSelf", name: "SelfMade", type: "agent", isOwner: true };
    assert.equal(announceCreatedOwnership(selfCreated, {}, "u1"), false);
    assert.equal(
      announceNewOwnership(selfCreated, { ownership: { default: OWNERSHIP.OBSERVER, u1: OWNERSHIP.OWNER } }, {}, "gm1"),
      false
    );

    // Actors directory tags owned agents with "Your agent" idempotently.
    const doc = makeMiniDom();
    const dir = doc.createElement("section");
    const row1 = doc.createElement("li");
    row1.setAttribute("data-entry-id", "a1");
    const name1 = doc.createElement("a");
    name1.className = "entry-name";
    row1.append(name1);
    const row2 = doc.createElement("li");
    row2.setAttribute("data-entry-id", "a2");
    const name2 = doc.createElement("a");
    name2.className = "entry-name";
    row2.append(name2);
    dir.append(row1, row2);

    const other = { id: "a2", uuid: "Actor.a2", name: "Observer", type: "agent", isOwner: false };
    actorDirectoryHelp(dir, player, [actor, other]);
    actorDirectoryHelp(dir, player, [actor, other]);
    assert.equal(row1.querySelectorAll(".sc2-your-agent").length, 1);
    assert.equal(row2.querySelectorAll(".sc2-your-agent").length, 0);
  } finally {
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
  }
});

test("pickPreferredAgent and openAgentChooser prefer acting combatant or single controlled token and stay single-instance", async () => {
  const a1 = { id: "a1", uuid: "Actor.a1", name: "Alpha", type: "agent", isOwner: true };
  const a2 = { id: "a2", uuid: "Actor.a2", name: "Bravo", type: "agent", isOwner: true };

  assert.equal(pickPreferredAgent([a1, a2], { combat: { started: true, combatant: { actor: a2 } } }), a2);
  assert.equal(pickPreferredAgent([a1, a2], { combat: null, controlledTokens: [{ actor: a2 }] }), a2);
  assert.equal(pickPreferredAgent([a1, a2], { combat: null, controlledTokens: [{ actor: a1 }, { actor: a2 }] }), a1);

  const prevFoundry = globalThis.foundry;
  let releaseWait;
  let waitCalls = 0;
  let broughtToFront = 0;
  globalThis.foundry = {
    applications: {
      api: {
        DialogV2: {
          wait: opts => {
            waitCalls++;
            const dialog = {
              bringToFront: () => broughtToFront++,
              close: () => releaseWait("cancel"),
              element: null
            };
            opts.render?.(null, dialog);
            return new Promise(resolve => {
              releaseWait = resolve;
            });
          }
        }
      }
    }
  };
  try {
    const first = openAgentChooser({ actors: [a1, a2], combat: null, controlledTokens: [] });
    // Second call while open focuses existing instance instead of stacking.
    const second = await openAgentChooser({ actors: [a1, a2], combat: null, controlledTokens: [] });
    assert.equal(second, null);
    assert.equal(waitCalls, 1);
    assert.equal(broughtToFront, 1);
    releaseWait("cancel");
    assert.equal(await first, null);
  } finally {
    globalThis.foundry = prevFoundry;
  }
});

test("starting plans preserve identity/kit, clear level-1 INT cache, deduplicate repeatable feat IDs, and reject level 2+", async () => {
  const templateDoc = {
    id: "nadia-rahman",
    name: "Nadia Rahman",
    type: "agent",
    system: {
      abilities: {
        str: { base: 10 },
        dex: { base: 12 },
        con: { base: 10 },
        int: { base: 14 },
        wis: { base: 12 },
        cha: { base: 16 }
      },
      progression: [{ classId: "advocate", vitality: 8, intelligenceModifier: 2, skills: { bluff: 4, impress: 4 } }],
      proficiencies: { handgun: { proficient: true, forte: false, proficientAt: 1, forteAt: 0 } },
      skillFortes: ["bluff"],
      interests: "Diplomacy, Opera",
      focuses: { bluff: ["alibi"] }
    },
    items: [
      { _id: "c1", type: "class", name: "Advocate", system: { identifier: "advocate", vitalityDie: 8 } },
      { _id: "o1", type: "origin", name: "Charming", system: { originType: "talent" } },
      { _id: "o2", type: "origin", name: "Diplomat", system: { originType: "specialty" } },
      { _id: "f1", type: "feat", name: "Talented", system: { choice: "bluff" } },
      { _id: "f1", type: "feat", name: "Talented", system: { choice: "impress" } },
      { _id: "w1", type: "weapon", name: "Walther PPK" }
    ]
  };

  const summary = summarizeStartingPlan(templateDoc);
  assert.equal(summary.className, "Advocate");
  assert.equal(summary.talentName, "Charming");
  assert.equal(summary.specialtyName, "Diplomat");

  // Level 2+ is rejected.
  assert.throws(() => buildStartingPlanPatch({ system: { level: 2 }, items: [] }, templateDoc), Refusal);

  // Level 0 blank draft (AgentData defaults: base 8) needs no confirmation; keeps identity, portrait, XP, action dice, and carried weapons.
  const blankDraft = {
    name: "My Custom Name",
    system: {
      level: 0,
      abilities: {
        str: { base: 8 },
        dex: { base: 8 },
        con: { base: 8 },
        int: { base: 8 },
        wis: { base: 8 },
        cha: { base: 8 }
      },
      progression: [],
      proficiencies: {},
      skillFortes: [],
      interests: ""
    },
    items: [{ id: "gear1", type: "weapon", name: "Custom Knife" }],
    flags: {},
    deleted: [],
    created: [],
    updated: [],
    async deleteEmbeddedDocuments(_t, ids) {
      this.deleted.push(...ids);
    },
    async createEmbeddedDocuments(_t, docs) {
      this.created.push(...docs);
    },
    async update(data, opts) {
      this.updated.push({ data, opts });
    }
  };
  assert.equal(hasBuildEdits(blankDraft), false);

  let confirmAsked = false;
  const res = await applyStartingPlan(blankDraft, templateDoc, {
    confirm: async () => {
      confirmAsked = true;
      return true;
    }
  });
  assert.equal(res.applied, true);
  assert.equal(confirmAsked, false);
  assert.deepEqual(blankDraft.deleted, []);
  // Weapon from template is NOT copied; repeatable feats have _id stripped for unique IDs.
  assert.equal(blankDraft.created.filter(i => i.type === "weapon").length, 0);
  const createdFeats = blankDraft.created.filter(i => i.type === "feat");
  assert.equal(createdFeats.length, 2);
  assert.equal(
    createdFeats.every(f => !("_id" in f)),
    true
  );
  assert.equal("name" in blankDraft.updated[0].data, false);
  assert.equal("intelligenceModifier" in blankDraft.updated[0].data["system.progression"][0], false);
  assert.deepEqual(blankDraft.updated[0].data["system.proficiencies"], templateDoc.system.proficiencies);
  assert.deepEqual(blankDraft.updated[0].data["system.skillFortes"], ["bluff"]);
  assert.equal(blankDraft.updated[0].data["system.interests"], "Diplomacy, Opera");

  // Level 1 draft with existing edits prompts for confirmation, clears startingIntelligenceModifier, and deletes stale proficiencies/focuses.
  const editedLevel1 = {
    ...blankDraft,
    system: {
      ...blankDraft.system,
      level: 1,
      startingIntelligenceModifier: 1,
      proficiencies: { rifle: { proficient: true, forte: false } },
      focuses: { athletics: ["climb"] }
    },
    items: [
      { id: "oldClass", type: "class", name: "Soldier" },
      { id: "gear1", type: "weapon", name: "Custom Knife" }
    ],
    deleted: [],
    created: [],
    updated: []
  };
  assert.equal(hasBuildEdits(editedLevel1), true);
  assert.equal(hasBuildEdits({ system: { focuses: { stealth: ["shadow"] } }, items: [], flags: {} }), true);
  const patch1 = buildStartingPlanPatch(editedLevel1, templateDoc);
  assert.deepEqual(patch1.deleteItemIds, ["oldClass"]);
  assert.equal(patch1.updateData["system.startingIntelligenceModifier"], null);
  assert.ok("-=rifle" in patch1.updateData["system.proficiencies"]);
  assert.ok("-=athletics" in patch1.updateData["system.focuses"]);

  // TOCTOU: if actor advances to level 2 while confirmation dialog is open, applyStartingPlan re-validates and refuses.
  await assert.rejects(
    () =>
      applyStartingPlan(editedLevel1, templateDoc, {
        confirm: async () => {
          editedLevel1.system.level = 2;
          return true;
        }
      }),
    Refusal
  );
});

test("SaveFeedback tracks per-field failures across overlapping saves and allows explicit dismissal", async () => {
  const doc = makeMiniDom();
  const root = doc.createElement("form");
  const header = doc.createElement("header");
  header.className = "window-header";
  const title = doc.createElement("h1");
  title.className = "window-title";
  header.append(title);
  const f1 = doc.createElement("input");
  f1.setAttribute("name", "system.codename");
  f1.value = "Old";
  f1.defaultValue = "Old";
  const f2 = doc.createElement("input");
  f2.setAttribute("name", "name");
  f2.value = "Agent";
  f2.defaultValue = "Agent";
  root.append(header, f1, f2);
  doc.root.append(root);

  let nextFail = false;
  class BaseSheet {
    constructor() {
      this.element = root;
      this.isEditable = true;
      this.document = { _source: { name: "Agent", system: { codename: "Old" } } };
    }
    _onRender() {}
    _onClose() {}
    async _processSubmitData() {
      if (nextFail) throw new Error("Save rejected");
    }
  }

  const sheet = new (SaveFeedback(BaseSheet))();
  sheet._onRender();

  // Fail save on system.codename; capture-phase change after input does not double-bump revision.
  f1.value = "Ghost";
  f1.dispatch("input");
  const revAfterInput = sheet._editRevision;
  f1.dispatch("change");
  assert.equal(sheet._editRevision, revAfterInput);
  nextFail = true;
  await assert.rejects(() => sheet._processSubmitData());
  assert.equal(sheet._unresolvedFailures.has("system.codename"), true);
  assert.equal(root.querySelector(".sc2-save-status").textContent, "Some changes didn't save");
  assert.ok(root.querySelector(".sc2-save-review-btn"));

  // Succeeding on a different field (name) does NOT clear system.codename's failure.
  f2.value = "Renamed";
  f2.dispatch("input");
  nextFail = false;
  sheet.document._source.name = "Renamed";
  await sheet._processSubmitData();
  assert.equal(sheet._unresolvedFailures.has("system.codename"), true);
  assert.equal(sheet._saveState, "error");

  // Dismissing clears the badge/Review button AND restores the DOM input to the saved value ("Old").
  sheet.dismissSaveFailures();
  assert.equal(sheet._unresolvedFailures.size, 0);
  assert.equal(sheet._saveState, "saved");
  assert.equal(f1.value, "Old");
  assert.equal(root.querySelector(".sc2-save-review-btn"), null);

  // Full-form retry save that succeeds reconciles a previously failed field automatically.
  f1.value = "RetryVal";
  f1.dispatch("input");
  nextFail = true;
  await assert.rejects(() => sheet._processSubmitData());
  assert.equal(sheet._unresolvedFailures.has("system.codename"), true);
  // Simulate full-form submit persisting f1 when another field triggers save.
  sheet.document._source.system.codename = "RetryVal";
  nextFail = false;
  await sheet._processSubmitData();
  assert.equal(sheet._unresolvedFailures.size, 0);
  assert.equal(sheet._saveState, "saved");

  // focusFailedField switches from Play to Edit mode, awaits render, and opens enclosing <details>.
  const details = doc.createElement("details");
  details.open = false;
  const hiddenField = doc.createElement("input");
  hiddenField.className = "edit-only";
  hiddenField.setAttribute("name", "system.misc.defense");
  details.append(hiddenField);
  sheet._editMode = false;
  sheet.render = async () => {
    root.append(details);
  };
  assert.equal(await sheet.focusFailedField("system.misc.defense"), true);
  assert.equal(sheet._editMode, true);
  assert.equal(details.open, true);
  assert.equal(hiddenField.focused, true);

  // Out-of-order overlapping saves on the same field: stale Save 1 rejecting after Save 2 succeeded never records a false error.
  const oooRoot = doc.createElement("form");
  const oooHeader = doc.createElement("header");
  oooHeader.className = "window-header";
  const oooTitle = doc.createElement("h1");
  oooTitle.className = "window-title";
  oooHeader.append(oooTitle);
  const oooField = doc.createElement("input");
  oooField.setAttribute("name", "system.codename");
  oooField.value = "Old";
  oooField.defaultValue = "Old";
  oooRoot.append(oooHeader, oooField);
  doc.root.append(oooRoot);

  let resolveSave1, rejectSave1, resolveSave2;
  const pendingSaves = [];
  class OutOfOrderBase {
    constructor() {
      this.element = oooRoot;
      this.isEditable = true;
      this.document = { _source: { system: { codename: "Old" } } };
    }
    _onRender() {}
    _onClose() {}
    _processSubmitData() {
      return new Promise((resolve, reject) => {
        pendingSaves.push({ resolve, reject });
      });
    }
  }
  const oooSheet = new (SaveFeedback(OutOfOrderBase))();
  oooSheet._onRender();
  oooField.value = "V1";
  oooField.dispatch("input");
  const p1 = oooSheet._processSubmitData().catch(() => {});
  ({ resolve: resolveSave1, reject: rejectSave1 } = pendingSaves.shift());
  void resolveSave1;
  oooField.value = "V2";
  oooField.dispatch("input");
  const p2 = oooSheet._processSubmitData();
  ({ resolve: resolveSave2 } = pendingSaves.shift());
  oooSheet.document._source.system.codename = "V2";
  resolveSave2();
  await p2;
  rejectSave1(new Error("Stale network error"));
  await p1;
  assert.equal(oooSheet._unresolvedFailures?.size ?? 0, 0);

  // Re-render discarding dirty DOM edits clears _dirtyFields.
  oooField.value = "V2";
  oooField.defaultValue = "V2";
  oooSheet._dirtyFields.set("system.codename", { name: "system.codename", attempted: "Stale", revision: 99 });
  oooSheet._saveState = "dirty";
  oooSheet._onRender();
  assert.equal(oooSheet._dirtyFields.size, 0);

  // Overlapping Save 2 (Field B) resolving without persisting Field A must NOT poison _savedFieldRevisions for Field A.
  const oooFieldB = doc.createElement("input");
  oooFieldB.setAttribute("name", "name");
  oooFieldB.value = "Agent";
  oooFieldB.defaultValue = "Agent";
  oooRoot.append(oooFieldB);
  oooSheet.document._source.name = "Agent";
  oooField.value = "UnpersistedA";
  oooField.dispatch("input");
  const pA = oooSheet._processSubmitData().catch(() => {});
  const saveA = pendingSaves.shift();
  oooFieldB.value = "PersistedB";
  oooFieldB.dispatch("input");
  const pB = oooSheet._processSubmitData();
  const saveB = pendingSaves.shift();
  // Save B persists ONLY name ("PersistedB"), NOT system.codename.
  oooSheet.document._source.name = "PersistedB";
  saveB.resolve();
  await pB;
  saveA.reject(new Error("Field A rejected"));
  await pA;
  assert.equal(oooSheet._unresolvedFailures.has("system.codename"), true);
  assert.equal(oooSheet._saveState, "error");

  // Coerced/clamped successful save ("" -> 0) with Foundry's expanded nested submitData clears _dirtyFields.
  oooSheet.dismissSaveFailures();
  oooSheet.document._source.system.codename = "0";
  oooField.value = "";
  oooField.dispatch("input");
  const pCoerced = oooSheet._processSubmitData(null, null, { system: { codename: "0" } });
  pendingSaves.shift().resolve();
  await pCoerced;
  assert.equal(oooSheet._dirtyFields.size, 0);
  oooFieldB.value = "BadB";
  oooFieldB.dispatch("input");
  const pFailB = oooSheet._processSubmitData(null, null, { name: "BadB" }).catch(() => {});
  pendingSaves.shift().reject(new Error("Field B rejected"));
  await pFailB;
  assert.equal(oooSheet._unresolvedFailures.has("name"), true);
  assert.equal(oooSheet._unresolvedFailures.has("system.codename"), false);

  // Re-rendering the sheet from saved data (resetting DOM input back to saved value) must NOT drop unresolved failures.
  oooFieldB.value = oooSheet.document._source.name;
  oooFieldB.defaultValue = oooSheet.document._source.name;
  oooSheet._onRender();
  assert.equal(oooSheet._unresolvedFailures.has("name"), true);
  assert.equal(oooSheet._saveState, "error");

  // Closing a sheet with unresolved failures and reopening resets save state cleanly to idle.
  oooSheet._onClose();
  oooSheet._onRender();
  assert.equal(oooSheet._unresolvedFailures.size, 0);
  assert.equal(oooSheet._saveState, "idle");
  assert.equal(oooRoot.querySelector(".sc2-save-status").textContent, "Auto-save on");
});
