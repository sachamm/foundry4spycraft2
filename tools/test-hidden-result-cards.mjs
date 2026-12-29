/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import {
  TARGET_NAME_SLOT,
  canRevealHiddenTargetTo,
  hiddenTargetRecipients
} from "../module/rules/target-visibility.mjs";

globalThis.Hooks = { on() {}, once() {}, callAll() {} };

let createdMessages = [];
let nextId = 1;

const gmUser = { id: "gm1", isGM: true, active: true };
const ownerUser = { id: "p-owner", isGM: false, active: true };
const otherPlayer = { id: "p-other", isGM: false, active: true };

globalThis.Actor = class {};
globalThis.CONFIG = {
  SPYCRAFT: cfg,
  ChatMessage: { modes: { public: {}, gm: {}, blind: {}, self: {} } },
  statusEffects: [
    { id: "nauseated", name: "Nauseated", img: "icons/svg/daze.svg" },
    { id: "unconscious", name: "Unconscious", img: "icons/svg/unconscious.svg" },
    { id: "fatigued", name: "Fatigued", img: "icons/svg/downgrade.svg" },
    { id: "dead", name: "Dead", img: "icons/svg/skull.svg" }
  ]
};
globalThis.game = {
  user: gmUser,
  users: [gmUser, ownerUser, otherPlayer],
  i18n: { lang: "en", localize: s => s },
  settings: { get: () => ({}) },
  scenes: { viewed: null, active: null, get: () => null },
  combats: [],
  combat: null,
  messages: new Map()
};
globalThis.foundry = {
  utils: {
    escapeHTML,
    randomID: (n = 8) => `r${nextId++}${"x".repeat(Math.max(1, n - 3))}`,
    getProperty: (obj, path) => path.split(".").reduce((cur, k) => cur?.[k], obj),
    setProperty: (obj, path, value) => {
      const parts = path.split(".");
      let cur = obj;
      for (const p of parts.slice(0, -1)) cur = cur[p] ??= {};
      cur[parts.at(-1)] = value;
    }
  },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ui = {
  notifications: { warn: () => null, info: () => null },
  chat: { updateMessage: () => {} }
};
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor: actor?.id, alias: actor?.name }),
  getWhisperRecipients: () => [gmUser],
  create: async data => {
    const id = `msg-${nextId++}`;
    const msg = {
      id,
      uuid: `ChatMessage.${id}`,
      author: globalThis.game.user,
      isAuthor: true,
      ...data,
      update: async patch => {
        for (const [k, v] of Object.entries(patch ?? {})) foundry.utils.setProperty(msg, k, v);
        return msg;
      }
    };
    createdMessages.push(msg);
    globalThis.game.messages.set(id, msg);
    return msg;
  }
};
globalThis.Roll = class FakeRoll {
  constructor(formula) {
    this.formula = formula;
  }
  async evaluate() {
    if (this.formula.includes("1d20")) {
      const m = this.formula.match(/\+\s*(\d+)/);
      this.dice = [{ total: 5 }];
      this.total = 5 + (m ? Number(m[1]) : 0);
    } else {
      this.dice = [{ total: 3 }];
      this.total = 3;
    }
    return this;
  }
  async toMessage(data, options) {
    return ChatMessage.create({ ...data, _options: options, rolls: [this] });
  }
};

const { applyDamage, postDamageReport } = await import("../module/apps/damage-application.mjs");
const { postNonLethalDamage } = await import("../module/apps/non-lethal-damage.mjs");
const { hazardSaveResolvers } = await import("../module/apps/hazards.mjs");
const { applyElectricalOutcome } = await import("../module/apps/electrical-outcomes.mjs");
const { applyUndo, undoSourceCard } = await import("../module/apps/undo.mjs");
const { rollPipeline } = await import("../module/rolls/index.mjs");

function makeActor({
  id = "npc-1",
  name = "Shadow Operative",
  type = "npc",
  hidden = true,
  dr = 3,
  vitality = 20,
  wounds = 12,
  ownerIds = []
} = {}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    documentName: "Actor",
    type,
    name,
    isOwner: true,
    visible: true,
    hasPlayerOwner: ownerIds.length > 0,
    statuses: new Set(),
    effects: [],
    flags: { spycraft2: {} },
    system: {
      ...(type === "npc" ? { npcType: "special", npcProfile: { enabled: true, kind: "special", qualities: [] } } : {}),
      vitality: { value: vitality, max: vitality },
      wounds: { value: wounds, max: wounds },
      deathThreshold: -10,
      dr: { melee: dr, other: dr },
      survivalStats: { resistances: { stress: 0, subdual: 0 }, resistanceSources: [] },
      stressThreshold: 5,
      subdualThreshold: 5,
      saves: { fort: { total: 4 }, ref: { total: 3 }, will: { total: 2 } },
      abilities: { con: { mod: 1 }, dex: { mod: 1 }, wis: { mod: 0 } },
      activeFeatNames: [],
      conditionContext: {}
    },
    testUserPermission: (user, level) => {
      if (user?.isGM) return true;
      return level === "OWNER" && ownerIds.includes(user?.id);
    },
    toObject: () => ({ system: structuredClone(actor.system), flags: structuredClone(actor.flags) }),
    update: async patch => {
      for (const [k, v] of Object.entries(patch ?? {})) foundry.utils.setProperty(actor, k, v);
      return actor;
    },
    createEmbeddedDocuments: async (_type, docs) => {
      for (const d of docs)
        actor.effects.push({ ...d, id: d._id ?? `e${nextId++}`, statuses: new Set(d.statuses ?? []) });
      return docs;
    },
    deleteEmbeddedDocuments: async (_type, ids) => {
      actor.effects = actor.effects.filter(e => !ids.includes(e.id));
    },
    toggleStatusEffect: async () => {}
  };
  const tokenDoc = {
    id: `tok-${id}`,
    uuid: `Scene.s1.Token.tok-${id}`,
    documentName: "Token",
    name,
    actorId: id,
    hidden,
    actor,
    object: { visible: !hidden, document: null },
    parent: null
  };
  tokenDoc.object.document = tokenDoc;
  actor.token = tokenDoc;
  actor.getActiveTokens = () => [tokenDoc.object];
  const scene = {
    id: "s1",
    tokenVision: false,
    tokens: Object.assign([tokenDoc], { get: tid => (tid === tokenDoc.id ? tokenDoc : null) })
  };
  tokenDoc.parent = scene;
  globalThis.canvas = { ready: true, visibility: { tokenVision: false }, scene };
  globalThis.game.scenes = { viewed: scene, active: scene, get: sid => (sid === "s1" ? scene : null) };
  globalThis.fromUuid = async uuid => (uuid === actor.uuid ? actor : uuid === tokenDoc.uuid ? tokenDoc : null);
  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : uuid === tokenDoc.uuid ? tokenDoc : null);
  return { actor, tokenDoc, scene };
}

function makeDamageCard(damage = 10) {
  const id = `dmg-${nextId++}`;
  const msg = {
    id,
    uuid: `ChatMessage.${id}`,
    author: gmUser,
    isAuthor: true,
    blind: false,
    whisper: [],
    rolls: [{ total: damage }],
    flags: {
      spycraft2: {
        actorUuid: "Actor.attacker",
        checkKind: "damage",
        rawTotal: damage,
        effectiveTotal: damage,
        damageProfile: { kind: "lethal", type: "", armorPiercing: 0, armorPiercingAll: false }
      }
    },
    update: async patch => {
      for (const [k, v] of Object.entries(patch ?? {})) {
        if (k.startsWith("flags.spycraft2.damageAppliedBy.-=")) {
          const entryId = k.slice("flags.spycraft2.damageAppliedBy.-=".length);
          delete msg.flags.spycraft2.damageAppliedBy?.[entryId];
        } else {
          foundry.utils.setProperty(msg, k, v);
        }
      }
      return msg;
    }
  };
  globalThis.game.messages.set(id, msg);
  return msg;
}

test("applyDamage on hidden NPC keeps public card minimal (rolled amount only, no report/DR/vitality), posts GM-only report card, and Undo + Show the card work", async () => {
  createdMessages = [];
  const { actor, tokenDoc } = makeActor({
    id: "hid-1",
    name: "Ghost Sniper",
    hidden: true,
    dr: 4,
    vitality: 20,
    wounds: 12
  });
  const dmgCard = makeDamageCard(10);

  // Partial DR (10 rolled, 4 DR -> 6 net): public line must say ONLY "10 lethal damage applied to the target"
  await applyDamage(dmgCard, { targetUuid: actor.uuid, damage: 10, kind: "lethal" });

  const applied = Object.values(dmgCard.flags.spycraft2.damageAppliedBy ?? {});
  assert.equal(applied.length, 1);
  assert.equal(applied[0].summary, "10 lethal damage applied to the target");
  assert.equal(applied[0].summaryTemplate, `10 lethal damage applied to ${TARGET_NAME_SLOT}`);
  assert.equal(applied[0].report, undefined, "hidden target must not inline report lines on the public damage card");
  assert.equal(applied[0].reportTemplates, undefined);
  assert.ok(!applied[0].summary.includes("before defenses"));
  assert.ok(!applied[0].summary.includes("DR"));
  assert.ok(!applied[0].summary.includes("Ghost"));

  const reportCard = createdMessages.find(
    m => m.flags?.spycraft2?.checkKind === "note" && m.flags.spycraft2.damageReport
  );
  assert.ok(reportCard, "detailed damage report must be posted as its own GM-only card");
  assert.deepEqual(reportCard.whisper, ["gm1"]);
  assert.equal(reportCard.speaker.alias, "Damage result");
  assert.equal(reportCard.flags.spycraft2.targetNameHidden, true);
  assert.ok(!reportCard.content.includes("Ghost"));

  // Card stays GM-only even after the token is revealed
  tokenDoc.hidden = false;
  assert.deepEqual(reportCard.whisper, ["gm1"]);
  tokenDoc.hidden = true;

  // Undo card links to damage card ("Show the card") and restores vitality
  const undoCard = createdMessages.find(m => m.flags?.spycraft2?.undo);
  assert.ok(undoCard);
  assert.equal(undoSourceCard(undoCard.flags.spycraft2.undo), dmgCard.id);
  assert.equal(actor.system.vitality.value, 14);
  assert.ok(await applyUndo(undoCard));
  assert.equal(actor.system.vitality.value, 20);

  // Full DR stopped case (3 rolled, 4 DR -> bruising): public line STILL says only rolled amount, not "stopped by DR"
  createdMessages = [];
  const dmgCard2 = makeDamageCard(3);
  await applyDamage(dmgCard2, { targetUuid: actor.uuid, damage: 3, kind: "lethal" });
  const applied2 = Object.values(dmgCard2.flags.spycraft2.damageAppliedBy ?? {});
  assert.equal(applied2[0].summary, "3 lethal damage applied to the target");
  assert.ok(!applied2[0].summary.includes("DR"));
  assert.ok(!applied2[0].summary.includes("bruising"));
  assert.equal(applied2[0].report, undefined);
});

test("player-requested damage on hidden NPC gives public applied line and offers pending save on GM-only card", async () => {
  createdMessages = [];
  const { actor } = makeActor({ id: "hid-2", name: "Hidden Boss", hidden: true, dr: 0, vitality: 10, wounds: 12 });
  const dmgCard = makeDamageCard(28); // massive damage -> pending Fortitude save!

  await applyDamage(dmgCard, { targetUuid: actor.uuid, damage: 28, kind: "lethal", hideTargetName: true });

  const applied = Object.values(dmgCard.flags.spycraft2.damageAppliedBy ?? {});
  assert.equal(applied[0].summary, "28 lethal damage applied to the target");
  assert.equal(applied[0].report, undefined);

  const reportCard = createdMessages.find(m => m.flags?.spycraft2?.pendingSave);
  assert.ok(reportCard, "pending save report must be posted");
  assert.deepEqual(reportCard.whisper, ["gm1"]);
  assert.equal(reportCard.flags.spycraft2.targetNameHidden, true);
  assert.equal(reportCard.flags.spycraft2.pendingSave.saveKey, "fort");

  // GC gets the Roll save control on that card
  const controls = rollPipeline.chatControls({
    message: reportCard,
    check: reportCard.flags.spycraft2,
    actor,
    user: gmUser,
    checkKind: "note"
  });
  assert.ok(controls.some(c => /Fortitude save/i.test(c.label)));
});

test("visible NPC posts inline report and before-defenses summary publicly, identical to main", async () => {
  createdMessages = [];
  const { actor } = makeActor({ id: "vis-1", name: "Visible Guard", hidden: false, dr: 4, vitality: 20, wounds: 12 });
  const dmgCard = makeDamageCard(10);

  await applyDamage(dmgCard, { targetUuid: actor.uuid, damage: 10, kind: "lethal" });

  const applied = Object.values(dmgCard.flags.spycraft2.damageAppliedBy ?? {});
  assert.equal(applied[0].summary, "6 lethal damage applied to Visible Guard (10 before defenses)");
  assert.ok(Array.isArray(applied[0].report) && applied[0].report.length > 0, "visible target keeps inline report");
  assert.equal(
    createdMessages.filter(m => m.flags?.spycraft2?.checkKind === "note" && m.flags.spycraft2.damageReport).length,
    0,
    "visible target should not post a separate report card when inline succeeds"
  );
});

test("hidden player-owned character includes its owner in whisper recipients and reveals its name to the owner", async () => {
  createdMessages = [];
  const { actor } = makeActor({
    id: "pc-1",
    name: "Agent Vega",
    type: "agent",
    hidden: true,
    dr: 2,
    vitality: 10,
    wounds: 12,
    ownerIds: [ownerUser.id]
  });

  assert.deepEqual(hiddenTargetRecipients(actor), ["gm1", "p-owner"]);
  assert.equal(canRevealHiddenTargetTo(actor, { user: gmUser }), true);
  assert.equal(canRevealHiddenTargetTo(actor, { user: ownerUser }), true);
  assert.equal(canRevealHiddenTargetTo(actor, { user: otherPlayer }), false);

  const report = await postDamageReport(actor, ["the target takes 6 lethal damage."], {
    hideTargetName: true,
    pendingSave: { saveKey: "fort", dc: 15, kind: "massiveDamage", damage: 26 }
  });
  assert.deepEqual(report.whisper, ["gm1", "p-owner"]);
  assert.ok(!report.whisper.includes(otherPlayer.id));
});

test("postNonLethalDamage, massiveDamage, thresholdSave and electrical follow-ups whisper for hidden targets and stay public for visible targets", async () => {
  // Hidden NPC
  createdMessages = [];
  const { actor: hidNpc } = makeActor({ id: "hid-3", name: "Covert Agent", hidden: true });

  await postNonLethalDamage(hidNpc, "stress", 6, "Hazard");
  const nlHidden = createdMessages.at(-1);
  assert.deepEqual(nlHidden.whisper, ["gm1"]);
  assert.equal(nlHidden.speaker.alias, "Damage result");

  const massiveHidden = await hazardSaveResolvers.get("massiveDamage")(hidNpc, { id: "s1" }, { damage: 25 }, true);
  assert.deepEqual(massiveHidden.whisper, ["gm1"]);

  const threshHidden = await hazardSaveResolvers.get("thresholdSave")(
    hidNpc,
    { id: "s2" },
    { damageKind: "stress" },
    true
  );
  assert.deepEqual(threshHidden.whisper, ["gm1"]);

  createdMessages = [];
  const elSaveMsg = {
    id: "save-el-h",
    uuid: "ChatMessage.save-el-h",
    whisper: [],
    flags: {
      spycraft2: {
        actorUuid: hidNpc.uuid,
        checkKind: "save",
        checkId: "fort",
        successConfirmed: false,
        resolved: true,
        targetNameHidden: true,
        hazardSave: { kind: "thresholdSave", typedDamageType: "electrical", electricalDamage: 8 }
      }
    },
    update: async () => elSaveMsg
  };
  await applyElectricalOutcome(hidNpc, elSaveMsg, { undo: false });
  assert.deepEqual(createdMessages[0].whisper, ["gm1"]);

  // Visible NPC: all stay public (no whisper)
  createdMessages = [];
  const { actor: visNpc } = makeActor({ id: "vis-2", name: "Open Guard", hidden: false });

  await postNonLethalDamage(visNpc, "stress", 6, "Hazard");
  assert.equal(createdMessages.at(-1).whisper, undefined);

  const massiveVis = await hazardSaveResolvers.get("massiveDamage")(visNpc, { id: "s3" }, { damage: 25 }, true);
  assert.equal(massiveVis.whisper, undefined);

  const threshVis = await hazardSaveResolvers.get("thresholdSave")(
    visNpc,
    { id: "s4" },
    { damageKind: "stress" },
    true
  );
  assert.equal(threshVis.whisper, undefined);

  createdMessages = [];
  const elSaveVis = {
    id: "save-el-v",
    uuid: "ChatMessage.save-el-v",
    whisper: [],
    flags: {
      spycraft2: {
        actorUuid: visNpc.uuid,
        checkKind: "save",
        checkId: "fort",
        successConfirmed: false,
        resolved: true,
        hazardSave: { kind: "thresholdSave", typedDamageType: "electrical", electricalDamage: 8 }
      }
    },
    update: async () => elSaveVis
  };
  await applyElectricalOutcome(visNpc, elSaveVis, { undo: false });
  assert.equal(createdMessages[0].whisper, undefined);
});
