/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { esc } from "../module/html.mjs";
import { reportText } from "../module/rules/damage-application.mjs";
import {
  TARGET_NAME_SLOT,
  fillTargetNameSlot,
  isHiddenCombatant,
  maskTargetNameWithSlot
} from "../module/rules/target-visibility.mjs";

const hookRegistry = new Map();
globalThis.Hooks = {
  on(event, fn) {
    if (!hookRegistry.has(event)) hookRegistry.set(event, []);
    hookRegistry.get(event).push(fn);
  },
  once() {},
  callAll() {}
};

let dialogInput = null;
let postedRolls = [];
let createdMessages = [];

globalThis.Actor = class {};
globalThis.CONFIG = {
  SPYCRAFT: cfg,
  ChatMessage: { modes: { public: {}, gm: {}, blind: {}, self: {} } },
  statusEffects: [
    { id: "nauseated", img: "icons/svg/daze.svg" },
    { id: "unconscious", img: "icons/svg/unconscious.svg" }
  ]
};
globalThis.game = {
  user: { id: "gm1", isGM: true, active: true },
  users: [{ id: "gm1", isGM: true, active: true }],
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
    randomID: (n = 8) => "id" + "x".repeat(Math.max(1, n - 2)),
    getProperty: (obj, path) => path.split(".").reduce((cur, k) => cur?.[k], obj)
  },
  applications: { api: { DialogV2: { input: async () => dialogInput } } }
};
globalThis.ui = {
  notifications: { warn: () => null, info: () => null },
  chat: { updateMessage: () => {} }
};
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor: actor?.id, alias: actor?.name }),
  getWhisperRecipients: () => [{ id: "gm1" }],
  create: async data => {
    const msg = {
      id: `msg-${createdMessages.length + 1}`,
      uuid: `ChatMessage.msg-${createdMessages.length + 1}`,
      author: globalThis.game?.user,
      isAuthor: true,
      ...data
    };
    createdMessages.push(msg);
    return msg;
  }
};
globalThis.Roll = class FakeRoll {
  constructor(formula, data = {}) {
    this.formula = formula;
    this.data = data;
  }
  async evaluate() {
    if (this.formula.includes("1d20")) {
      const m = this.formula.match(/\+\s*(\d+)/);
      const add = this.data?.total !== undefined ? Number(this.data.total) || 0 : m ? Number(m[1]) : 0;
      this.dice = [{ total: 4 }];
      this.total = 4 + add;
    } else {
      this.dice = [{ total: 3 }];
      this.total = 3;
    }
    return this;
  }
  async toMessage(data, options) {
    const msg = {
      id: `roll-${postedRolls.length + 1}`,
      uuid: `ChatMessage.roll-${postedRolls.length + 1}`,
      ...data,
      _options: options,
      rolls: [this],
      update: async () => msg
    };
    postedRolls.push(msg);
    return msg;
  }
};

const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { rollReportedSave, settleAttackResolution } = await import("../module/apps/damage-application.mjs");
const { deliverFlatFootedEnd } = await import("../module/apps/flat-footed-delivery.mjs");
const { applyUndo, withUndo } = await import("../module/apps/undo.mjs");
const { hazardSaveResolvers } = await import("../module/apps/hazards.mjs");
const { applyElectricalOutcome } = await import("../module/apps/electrical-outcomes.mjs");

function makeSpecialNpc({ name = 'Sam "Ace" O\'Neil & Co', hidden = true, gcOnlyRolls = false } = {}) {
  const npc = new SpycraftActor();
  const tokenDoc = {
    id: "tok-spec",
    uuid: "Scene.s1.Token.tok-spec",
    documentName: "Token",
    name,
    actorId: "npc-spec",
    hidden,
    actor: npc,
    object: { visible: !hidden, document: null },
    parent: null
  };
  tokenDoc.object.document = tokenDoc;
  Object.assign(npc, {
    id: "npc-spec",
    uuid: "Actor.npc-spec",
    documentName: "Actor",
    type: "npc",
    name,
    isOwner: true,
    visible: true,
    token: tokenDoc,
    statuses: new Set(),
    effects: [],
    flags: { spycraft2: { ...(gcOnlyRolls ? { gcOnlyRolls: true } : {}) } },
    system: {
      npcProfile: { enabled: true, kind: "special", qualities: [] },
      activeFeatNames: ["Swamp Training"], // forces askContext dialog in rollSave!
      conditionContext: {},
      saves: { fort: { total: 4 }, ref: { total: 3 }, will: { total: 2 } },
      vitality: { value: 20, max: 20 },
      wounds: { value: 10, max: 10 },
      deathThreshold: -10,
      abilities: { con: { mod: 1 }, dex: { mod: 1 }, wis: { mod: 0 } }
    },
    getActiveTokens: () => [tokenDoc.object],
    update: async changes => {
      for (const [k, v] of Object.entries(changes ?? {})) {
        if (k.startsWith("flags.spycraft2.electricalOutcomes.")) {
          const id = k.slice("flags.spycraft2.electricalOutcomes.".length);
          npc.flags.spycraft2.electricalOutcomes ??= {};
          npc.flags.spycraft2.electricalOutcomes[id] = v;
        }
      }
    },
    createEmbeddedDocuments: async (_type, docs) => {
      for (const d of docs) npc.effects.push({ ...d, id: d._id, statuses: new Set(d.statuses ?? []) });
      return docs;
    }
  });
  const scene = {
    id: "s1",
    tokenVision: false,
    tokens: Object.assign([tokenDoc], { get: id => (id === tokenDoc.id ? tokenDoc : null) })
  };
  tokenDoc.parent = scene;
  globalThis.canvas = { ready: true, visibility: { tokenVision: false }, scene };
  globalThis.game.scenes = { viewed: scene, active: scene, get: id => (id === "s1" ? scene : null) };
  globalThis.fromUuidSync = uuid => (uuid === npc.uuid ? npc : uuid === tokenDoc.uuid ? tokenDoc : null);
  return { npc, tokenDoc, scene };
}

test("rollReportedSave through real rollSave & rollCheck keeps hidden special NPC save GM-only and neutral even after dialog", async () => {
  postedRolls = [];
  createdMessages = [];
  dialogInput = { situationalModifier: 0 }; // dialog runs and replaces `input`!

  const { npc } = makeSpecialNpc({ name: 'Sam "Ace" O\'Neil & Co', hidden: true });
  const pendingMsg = {
    id: "pend-1",
    uuid: "ChatMessage.pend-1",
    flags: {
      spycraft2: {
        actorUuid: npc.uuid,
        checkKind: "note",
        targetNameHidden: true,
        pendingSave: { saveKey: "fort", dc: 15, kind: "massiveDamage", damage: 28 }
      }
    },
    update: async () => pendingMsg
  };

  const card = await rollReportedSave(pendingMsg);
  assert.ok(card, "rollReportedSave should post a save card");
  assert.deepEqual(card._options, { messageMode: "gm" }, "hidden special NPC save must be GM-only");
  assert.equal(card.speaker.alias, "Save");
  assert.equal(card.speaker.actor, undefined);
  assert.equal(card.flags.spycraft2.targetNameHidden, true);
  assert.ok(!JSON.stringify({ speaker: card.speaker, flavor: card.flavor, flags: card.flags }).includes(npc.name));

  // Visible special NPC without gcOnlyRolls: posts publicly with speaker name
  postedRolls = [];
  const { npc: visNpc } = makeSpecialNpc({ name: "Visible Boss", hidden: false, gcOnlyRolls: false });
  const visPending = {
    id: "pend-2",
    uuid: "ChatMessage.pend-2",
    flags: {
      spycraft2: {
        actorUuid: visNpc.uuid,
        checkKind: "note",
        pendingSave: { saveKey: "fort", dc: 15, kind: "massiveDamage", damage: 28 }
      }
    },
    update: async () => visPending
  };
  const visCard = await rollReportedSave(visPending);
  assert.deepEqual(visCard._options, {});
  assert.equal(visCard.speaker.alias, "Visible Boss");
  assert.equal(visCard.flags.spycraft2.targetNameHidden, undefined);

  // Visible special NPC with gcOnlyRolls: posts GM-only via npcRollMode, keeps speaker name
  postedRolls = [];
  const { npc: gcOnlyNpc } = makeSpecialNpc({ name: "Private Boss", hidden: false, gcOnlyRolls: true });
  const gcOnlyPending = {
    id: "pend-3",
    uuid: "ChatMessage.pend-3",
    flags: {
      spycraft2: {
        actorUuid: gcOnlyNpc.uuid,
        checkKind: "note",
        pendingSave: { saveKey: "fort", dc: 15, kind: "massiveDamage", damage: 28 }
      }
    },
    update: async () => gcOnlyPending
  };
  const gcOnlyCard = await rollReportedSave(gcOnlyPending);
  assert.deepEqual(gcOnlyCard._options, { messageMode: "gm" });
  assert.equal(gcOnlyCard.speaker.alias, "Private Boss");
  assert.equal(gcOnlyCard.flags.spycraft2.targetNameHidden, undefined);
});

test('quoted target name Sam "Ace" O\'Neil & Co is masked in HTML lines, decoded cleanly by reportText, and restored for GC', () => {
  const quoted = 'Sam "Ace" O\'Neil & Co';
  const actor = { name: quoted, token: { name: quoted } };
  const htmlLine = `${esc(quoted)} fails the save against massive damage.`;
  const masked = maskTargetNameWithSlot(htmlLine, actor, { html: true });

  assert.ok(!masked.text.includes("Sam"), `masked text leaked name: ${masked.text}`);
  assert.ok(!masked.text.includes("Ace"), `masked text leaked quoted nickname: ${masked.text}`);
  assert.ok(!masked.text.includes("Neil"), `masked text leaked apostrophe surname: ${masked.text}`);
  assert.equal(masked.text, "the target fails the save against massive damage.");
  assert.equal(masked.template, `${TARGET_NAME_SLOT} fails the save against massive damage.`);

  // reportText decodes &#x27;, &quot;, &amp; properly (no raw &#x27; left behind)
  const plain = reportText([htmlLine])[0];
  assert.equal(plain, `${quoted} fails the save against massive damage.`);
  assert.ok(!plain.includes("&#x27;"));

  // Restoring for GC yields the exact quoted name
  const restored = fillTargetNameSlot(reportText([masked.template])[0], quoted, reportText([masked.text])[0]);
  assert.equal(restored, `${quoted} fails the save against massive damage.`);
});

test("massiveDamage, thresholdSave and electrical follow-ups mask hidden quoted NPC name", async () => {
  createdMessages = [];
  const quoted = 'Sam "Ace" O\'Neil & Co';
  const { npc } = makeSpecialNpc({ name: quoted, hidden: true });

  // 1) massiveDamage failed save follow-up
  const massiveResolver = hazardSaveResolvers.get("massiveDamage");
  const massiveCard = await massiveResolver(npc, { id: "save-m1" }, { damage: 28, toMinusNine: false }, false);
  assert.equal(massiveCard.speaker.alias, "Damage result");
  assert.equal(massiveCard.flags.spycraft2.targetNameHidden, true);
  assert.ok(!massiveCard.content.includes("Sam"));
  assert.ok(!massiveCard.content.includes("Ace"));
  assert.ok(!massiveCard.content.includes("Neil"));
  assert.ok(massiveCard.flags.spycraft2.reportTemplates[0].includes(TARGET_NAME_SLOT));

  // 2) thresholdSave (subdual unconscious + electrical) follow-up
  createdMessages = [];
  const thresholdResolver = hazardSaveResolvers.get("thresholdSave");
  const thresholdCard = await thresholdResolver(
    npc,
    { id: "save-t1", uuid: "ChatMessage.save-t1", whisper: ["gm1"], flags: { spycraft2: { targetNameHidden: true } } },
    { damageKind: "subdual", dc: 15, knockoutBase: "minutes" },
    false,
    { effectiveTotal: 8 }
  );
  assert.equal(thresholdCard.speaker.alias, "Damage result");
  assert.equal(thresholdCard.flags.spycraft2.targetNameHidden, true);
  assert.ok(!thresholdCard.content.includes("Sam"));
  assert.ok(!thresholdCard.content.includes("Ace"));
  assert.ok(!thresholdCard.content.includes("Neil"));
  assert.ok(thresholdCard.flags.spycraft2.reportTemplates[0].includes(TARGET_NAME_SLOT));

  // 3) applyElectricalOutcome follow-up
  createdMessages = [];
  const saveMsg = {
    id: "save-el1",
    uuid: "ChatMessage.save-el1",
    whisper: ["gm1"],
    flags: {
      spycraft2: {
        actorUuid: npc.uuid,
        checkKind: "save",
        checkId: "fort",
        successConfirmed: false,
        resolved: true,
        targetNameHidden: true,
        hazardSave: { kind: "thresholdSave", typedDamageType: "electrical", electricalDamage: 8 }
      }
    },
    update: async () => saveMsg
  };
  await applyElectricalOutcome(npc, saveMsg, { undo: false });
  assert.equal(createdMessages.length, 1);
  const elCard = createdMessages[0];
  assert.equal(elCard.speaker.alias, "Damage result");
  assert.equal(elCard.flags?.spycraft2?.targetNameHidden, true);
  assert.ok(!elCard.content.includes("Sam"), `electrical card leaked name: ${elCard.content}`);
  assert.ok(!elCard.content.includes("Neil"), `electrical card leaked surname: ${elCard.content}`);
  assert.ok(elCard.flags.spycraft2.reportTemplates[0].includes(TARGET_NAME_SLOT));
});

test("isHiddenCombatant counts only started combats and real updateToken hook ignores token movement", () => {
  const { npc, tokenDoc, scene } = makeSpecialNpc({ name: "Shadow", hidden: false });

  // Unstarted combat with hidden combatant does NOT mark actor as hidden
  globalThis.game.combat = { scene, started: false, combatants: [{ actor: npc, hidden: true }] };
  assert.equal(isHiddenCombatant(npc), false);

  // Started combat with hidden combatant DOES mark actor as hidden
  globalThis.game.combat = { scene, started: true, combatants: [{ actor: npc, hidden: true }] };
  assert.equal(isHiddenCombatant(npc), true);
  globalThis.game.combat = null;

  // Real registered updateToken hook: movement { x, y } triggers ZERO redraws; { hidden: false } redraws flagged card
  const flaggedAttack = {
    id: "m-flag",
    flags: { spycraft2: { checkKind: "attack", attackContext: { targetActorUuid: npc.uuid, targetNameHidden: true } } }
  };
  globalThis.game.messages = [flaggedAttack];
  const redrawn = [];
  globalThis.ui.chat.updateMessage = m => redrawn.push(m.id);

  const updateTokenHooks = hookRegistry.get("updateToken") ?? [];
  assert.ok(updateTokenHooks.length > 0, "updateToken hook must be registered");
  for (const fn of updateTokenHooks) fn(tokenDoc, { x: 350, y: 450 });
  assert.deepEqual(redrawn, [], "token movement must not redraw chat cards");

  for (const fn of updateTokenHooks) fn(tokenDoc, { hidden: false });
  assert.deepEqual(redrawn, ["m-flag"], "token hidden change must redraw flagged card");
});

test("flat-footed end Undo notes mask hidden targets on both direct and queued delivery paths, keep visible targets unchanged, and Undo restores flat-footed", async () => {
  const prevFromUuid = globalThis.fromUuid;
  const prevStatusEffects = globalThis.CONFIG.statusEffects;
  try {
    globalThis.CONFIG.statusEffects = [
      ...prevStatusEffects,
      { id: "flat-footed", name: "Flat-footed", img: "icons/svg/paralysis.svg" }
    ];

    const attachFlatFooted = actor => {
      const ffEffect = {
        id: "eff-ff",
        _id: "eff-ff",
        name: "Flat-footed",
        statuses: new Set(["flat-footed"]),
        flags: {},
        toObject: () => ({ _id: "eff-ff", name: "Flat-footed", statuses: ["flat-footed"], flags: {} })
      };
      actor.effects = [ffEffect];
      actor.appliedEffects = [ffEffect];
      actor.statuses = new Set(["flat-footed"]);
      actor.toObject = () => ({ system: actor.system, flags: actor.flags });
      actor.deleteEmbeddedDocuments = async (_type, ids) => {
        actor.effects = actor.effects.filter(e => !ids.includes(e.id));
        actor.appliedEffects = [...actor.effects];
        if (!actor.effects.some(e => e.statuses?.has("flat-footed"))) actor.statuses.delete("flat-footed");
      };
      actor.createEmbeddedDocuments = async (_type, docs) => {
        for (const d of docs) {
          const eff = {
            ...d,
            id: d._id ?? "eff-restored",
            statuses: new Set(d.statuses ?? []),
            toObject: () => ({ ...d })
          };
          actor.effects.push(eff);
          actor.appliedEffects = [...actor.effects];
          for (const s of eff.statuses) actor.statuses.add(s);
        }
        return docs;
      };
      actor.toggleStatusEffect = async (statusId, { active }) => {
        if (!active) await actor.deleteEmbeddedDocuments("ActiveEffect", ["eff-ff"]);
      };
    };

    // 1) Direct GC-owned hidden target path (settleAttackResolution)
    createdMessages = [];
    const quoted = 'Sam "Ace" O\'Neil';
    const { npc: hiddenNpc } = makeSpecialNpc({ name: quoted, hidden: true });
    attachFlatFooted(hiddenNpc);
    const attacker = new SpycraftActor();
    Object.assign(attacker, {
      id: "atk-1",
      uuid: "Actor.atk-1",
      documentName: "Actor",
      type: "npc",
      name: "Patrol",
      isOwner: true,
      system: { activeFeatNames: [], classLevels: {} },
      confirmCheckOutcome: async (msg, { succeeded } = {}) => {
        msg.flags.spycraft2.successConfirmed = succeeded;
      }
    });
    const attackMsg = {
      id: "atk-msg-1",
      uuid: "ChatMessage.atk-msg-1",
      isAuthor: true,
      author: { id: "gm1", isGM: true },
      flags: {
        spycraft2: {
          actorUuid: attacker.uuid,
          checkKind: "attack",
          rawTotal: 19,
          effectiveTotal: 19,
          weaponProficiency: "handgun",
          attackContext: { targetActorUuid: hiddenNpc.uuid, targetNameHidden: true }
        }
      },
      update: async patch => {
        if (patch["flags.spycraft2.attackResolution"]) {
          attackMsg.flags.spycraft2.attackResolution = patch["flags.spycraft2.attackResolution"];
        }
        return attackMsg;
      }
    };
    globalThis.fromUuid = async uuid =>
      uuid === hiddenNpc.uuid ? hiddenNpc : uuid === attacker.uuid ? attacker : null;
    globalThis.fromUuidSync = uuid => (uuid === hiddenNpc.uuid ? hiddenNpc : uuid === attacker.uuid ? attacker : null);

    await settleAttackResolution(attackMsg, attacker, hiddenNpc, {
      targetUuid: hiddenNpc.uuid,
      targetNameHidden: true,
      defense: 14,
      defenseHidden: true,
      total: 19,
      hit: true,
      hits: 1,
      margin: 5
    });

    assert.equal(hiddenNpc.statuses.has("flat-footed"), false, "hit must clear flat-footed");
    const directUndo = createdMessages.find(m => m.flags?.spycraft2?.undo?.flatFootedEndAttackUuid === attackMsg.uuid);
    assert.ok(directUndo, "direct flat-footed end must post an Undo note");
    const directRecord = directUndo.flags.spycraft2.undo;
    assert.equal(directRecord.label, "Hit ends the target's flat-footedness");
    assert.equal(directRecord.targetNameHidden, true);
    assert.equal(directRecord.labelTemplate, `Hit ends ${TARGET_NAME_SLOT}'s flat-footedness`);
    assert.equal(directRecord.entries[0].name, "the target");
    assert.ok(!JSON.stringify({ content: directUndo.content, flags: directUndo.flags }).includes("Sam"));
    assert.ok(!JSON.stringify({ content: directUndo.content, flags: directUndo.flags }).includes("Neil"));

    // Undo restores flat-footed on the hidden target
    directUndo.isAuthor = true;
    directUndo.update = async () => directUndo;
    const restoredNames = await applyUndo(directUndo);
    assert.ok(restoredNames, "applyUndo must succeed");
    assert.equal(hiddenNpc.statuses.has("flat-footed"), true, "Undo must restore flat-footed on hidden target");

    // 2) Queued delivery hidden target path (deliverFlatFootedEnd)
    createdMessages = [];
    const queuedMsg = {
      id: "atk-msg-2",
      uuid: "ChatMessage.atk-msg-2",
      isAuthor: true,
      author: { id: "gm1", isGM: true },
      flags: {
        spycraft2: {
          actorUuid: attacker.uuid,
          checkKind: "attack",
          attackResolution: { targetUuid: hiddenNpc.uuid, targetNameHidden: true, hit: true, hits: 1 },
          flatFootedEnd: {
            state: "waiting",
            targetUuid: hiddenNpc.uuid,
            attackerUuid: attacker.uuid,
            sources: JSON.stringify([["eff-ff", null, null]]),
            combat: null
          }
        }
      },
      update: async patch => {
        if (patch["flags.spycraft2.flatFootedEnd"]) {
          queuedMsg.flags.spycraft2.flatFootedEnd = patch["flags.spycraft2.flatFootedEnd"];
        }
        return queuedMsg;
      }
    };
    const delivered = await deliverFlatFootedEnd(queuedMsg);
    assert.equal(delivered, true);
    assert.equal(hiddenNpc.statuses.has("flat-footed"), false);
    const queuedUndo = createdMessages.find(m => m.flags?.spycraft2?.undo?.flatFootedEndAttackUuid === queuedMsg.uuid);
    assert.ok(queuedUndo, "queued flat-footed delivery must post an Undo note");
    const queuedRecord = queuedUndo.flags.spycraft2.undo;
    assert.equal(queuedRecord.label, "Hit ends the target's flat-footedness");
    assert.equal(queuedRecord.targetNameHidden, true);
    assert.equal(queuedRecord.labelTemplate, `Hit ends ${TARGET_NAME_SLOT}'s flat-footedness`);
    assert.equal(queuedRecord.entries[0].name, "the target");
    assert.ok(!JSON.stringify({ content: queuedUndo.content, flags: queuedUndo.flags }).includes("Sam"));

    // Undo restores flat-footed after queued delivery too
    queuedUndo.isAuthor = true;
    queuedUndo.update = async () => queuedUndo;
    assert.ok(await applyUndo(queuedUndo));
    assert.equal(hiddenNpc.statuses.has("flat-footed"), true, "Undo must restore flat-footed after queued delivery");

    // 3) Visible target control: identical to main (real name stored, no targetNameHidden or labelTemplate)
    createdMessages = [];
    const { npc: visNpc } = makeSpecialNpc({ name: "Visible Guard", hidden: false });
    attachFlatFooted(visNpc);
    globalThis.fromUuid = async uuid => (uuid === visNpc.uuid ? visNpc : uuid === attacker.uuid ? attacker : null);
    globalThis.fromUuidSync = uuid => (uuid === visNpc.uuid ? visNpc : uuid === attacker.uuid ? attacker : null);
    const visMsg = {
      id: "atk-msg-3",
      uuid: "ChatMessage.atk-msg-3",
      isAuthor: true,
      author: { id: "gm1", isGM: true },
      flags: {
        spycraft2: {
          actorUuid: attacker.uuid,
          checkKind: "attack",
          rawTotal: 19,
          effectiveTotal: 19,
          weaponProficiency: "handgun",
          attackContext: { targetActorUuid: visNpc.uuid }
        }
      },
      update: async () => visMsg
    };
    await settleAttackResolution(visMsg, attacker, visNpc, {
      targetUuid: visNpc.uuid,
      targetName: "Visible Guard",
      defense: 14,
      defenseHidden: true,
      total: 19,
      hit: true,
      hits: 1,
      margin: 5
    });
    const visUndo = createdMessages.find(m => m.flags?.spycraft2?.undo?.flatFootedEndAttackUuid === visMsg.uuid);
    assert.ok(visUndo);
    assert.equal(visUndo.flags.spycraft2.undo.label, "Hit ends Visible Guard's flat-footedness");
    assert.equal(visUndo.flags.spycraft2.undo.targetNameHidden, undefined);
    assert.equal(visUndo.flags.spycraft2.undo.labelTemplate, undefined);
    assert.equal(visUndo.flags.spycraft2.undo.entries[0].name, "Visible Guard");

    // 4) Partial failure with function `extra` still masks entries and keeps targetNameHidden + labelTemplate
    createdMessages = [];
    const { npc: failNpc } = makeSpecialNpc({ name: 'Sam "Ace" O\'Neil', hidden: true });
    failNpc.toObject = () => ({ system: structuredClone(failNpc.system), flags: failNpc.flags });
    await assert.rejects(
      () =>
        withUndo(
          [failNpc],
          "Damage save: the target",
          async () => {
            failNpc.system.wounds.value = 5;
            throw new Error("midway failure");
          },
          res => ({ resultCards: res ? [{ messageId: res.id, actorUuid: failNpc.uuid }] : [] }),
          { targetNameHidden: true, labelTemplate: `Damage save: ${TARGET_NAME_SLOT}` }
        ),
      /midway failure/
    );
    const failUndo = createdMessages[0];
    assert.ok(failUndo, "partial failure still posts an Undo note");
    assert.equal(failUndo.flags.spycraft2.undo.targetNameHidden, true);
    assert.equal(failUndo.flags.spycraft2.undo.label, "Damage save: the target (stopped part way)");
    assert.equal(failUndo.flags.spycraft2.undo.labelTemplate, `Damage save: ${TARGET_NAME_SLOT} (stopped part way)`);
    assert.equal(failUndo.flags.spycraft2.undo.entries[0].name, "the target");
    assert.ok(!JSON.stringify({ content: failUndo.content, flags: failUndo.flags }).includes("Sam"));
  } finally {
    globalThis.fromUuid = prevFromUuid;
    globalThis.CONFIG.statusEffects = prevStatusEffects;
  }
});
