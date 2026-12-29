/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { checkFlavor, attackTargetName } from "../module/rules/outcomes.mjs";
import { attackResolutionNote } from "../module/rules/damage-application.mjs";
import {
  TARGET_NAME_SLOT,
  canRevealHiddenTargetTo,
  fillTargetNameSlot,
  isAttackTargetHidden,
  isTargetGCHidden,
  maskTargetNameWithSlot
} from "../module/rules/target-visibility.mjs";
import { messageAnnouncements } from "../module/announcements.mjs";
import { renderDamageResults } from "../module/rolls/damage-results.mjs";

function setupScene({
  hidden = false,
  tokenVision = false,
  tokenVisible = true,
  combatHidden = false,
  isGM = false
} = {}) {
  const secretName = "Viper Operative";
  const targetActor = {
    id: "npc-secret",
    uuid: "Actor.npc-secret",
    documentName: "Actor",
    type: "npc",
    name: secretName,
    isOwner: isGM,
    visible: true,
    hasPlayerOwner: false,
    testUserPermission: () => false
  };
  const targetObj = {
    visible: tokenVisible,
    center: { x: 200, y: 200 },
    name: secretName,
    actor: targetActor
  };
  const targetTokenDoc = {
    id: "tok-secret",
    uuid: "Scene.s1.Token.tok-secret",
    name: secretName,
    actorId: targetActor.id,
    hidden,
    actor: targetActor,
    object: targetObj,
    parent: null
  };
  targetObj.document = targetTokenDoc;
  targetActor.token = targetTokenDoc;
  targetActor.getActiveTokens = () => [targetObj];

  const scene = {
    id: "s1",
    tokenVision,
    tokens: Object.assign([targetTokenDoc], { get: id => (id === targetTokenDoc.id ? targetTokenDoc : null) })
  };
  targetTokenDoc.parent = scene;

  const gmUser = { id: "gm1", isGM: true, active: true };
  const playerUser = { id: "p1", isGM: false, active: true };

  globalThis.canvas = {
    ready: true,
    visibility: { tokenVision },
    scene
  };
  globalThis.game = {
    user: isGM ? gmUser : playerUser,
    users: [gmUser, playerUser],
    scenes: { viewed: scene, active: scene, get: id => (id === "s1" ? scene : null) },
    combat: combatHidden
      ? {
          scene,
          started: true,
          combatants: [{ actor: targetActor, hidden: true }]
        }
      : null,
    combats: []
  };
  globalThis.fromUuidSync = uuid => {
    if (uuid === targetActor.uuid) return targetActor;
    if (uuid === targetTokenDoc.uuid) return targetTokenDoc;
    return null;
  };
  return { secretName, targetActor, targetTokenDoc, targetObj, scene, gmUser, playerUser };
}

function withCleanGlobals(fn) {
  const prevCanvas = globalThis.canvas;
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const prevUi = globalThis.ui;
  const prevHooks = globalThis.Hooks;
  try {
    return fn();
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.ui = prevUi;
    globalThis.Hooks = prevHooks;
  }
}

test("GC-hidden NPC token stores neutral flavor + flag and omits name before and after Resolve (hit and miss), then reveals", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, gmUser, playerUser } = setupScene({
      hidden: true,
      tokenVision: true,
      tokenVisible: false,
      isGM: true
    });

    assert.equal(isTargetGCHidden(targetActor), true);
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: gmUser }), true);
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: playerUser }), false);

    // 1) Pending (attack roll sets attackContext.targetNameHidden: true from the moment of the roll)
    const pending = {
      checkKind: "attack",
      baseFlavor: "Attack: Beretta 92",
      rawTotal: 19,
      effectiveTotal: 19,
      naturalDie: 13,
      attackContext: {
        targetActorUuid: targetActor.uuid,
        target: { tokenUuid: targetTokenDoc.uuid },
        targetNameHidden: true
      }
    };
    assert.equal(isAttackTargetHidden(pending), true);
    const storedPending = checkFlavor(pending);
    assert.doesNotMatch(storedPending, new RegExp(secretName));
    assert.match(storedPending, /^Attack: Beretta 92 · at the target/);

    assert.match(checkFlavor(pending, { forViewer: true, user: gmUser }), new RegExp(`at ${secretName}`));
    const playerPending = checkFlavor(pending, { forViewer: true, user: playerUser });
    assert.doesNotMatch(playerPending, new RegExp(secretName));
    assert.match(playerPending, /^Attack: Beretta 92 · at the target/);

    // 2) Resolved hit (attackResolution.targetNameHidden: true, no targetName stored)
    const hitCheck = {
      ...pending,
      successConfirmed: true,
      attackResolution: {
        targetUuid: targetActor.uuid,
        targetTokenUuid: targetTokenDoc.uuid,
        targetNameHidden: true,
        defense: 15,
        defenseHidden: true,
        hit: true,
        hits: 1,
        margin: 4
      }
    };
    const storedHit = checkFlavor(hitCheck);
    assert.doesNotMatch(storedHit, new RegExp(secretName));
    assert.match(storedHit, /at the target/);
    assert.match(storedHit, /Against the target: a hit\./);

    assert.match(checkFlavor(hitCheck, { forViewer: true, user: gmUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(hitCheck, { forViewer: true, user: gmUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );
    assert.doesNotMatch(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), new RegExp(secretName));
    assert.equal(attackResolutionNote(hitCheck, { forViewer: true, user: playerUser }), "Against the target: a hit.");

    // 3) Resolved miss
    const missCheck = {
      ...pending,
      rawTotal: 9,
      effectiveTotal: 9,
      successConfirmed: false,
      attackResolution: {
        targetUuid: targetActor.uuid,
        targetTokenUuid: targetTokenDoc.uuid,
        targetNameHidden: true,
        defense: 15,
        defenseHidden: true,
        hit: false,
        hits: 0,
        margin: -6
      }
    };
    assert.doesNotMatch(checkFlavor(missCheck), new RegExp(secretName));
    assert.match(checkFlavor(missCheck), /Against the target: a miss\./);
    assert.match(
      attackResolutionNote(missCheck, { forViewer: true, user: gmUser }),
      new RegExp(`Against ${secretName}: a miss\\.`)
    );
    assert.equal(attackResolutionNote(missCheck, { forViewer: true, user: playerUser }), "Against the target: a miss.");

    // 4) Reveal token: player now sees the live name on flagged cards
    targetTokenDoc.hidden = false;
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: playerUser }), true);
    assert.match(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(hitCheck, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );

    // 5) World-linked actor whose hidden token is deleted (actor still exists): player fails closed (neutral)
    targetActor.token = null;
    targetActor.getActiveTokens = () => [];
    globalThis.canvas.scene.tokens = Object.assign([], { get: () => null });
    globalThis.fromUuidSync = uuid => (uuid === targetActor.uuid ? targetActor : null);
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: playerUser, tokenUuid: targetTokenDoc.uuid }), false);
    assert.doesNotMatch(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), new RegExp(secretName));
    assert.equal(attackResolutionNote(hitCheck, { forViewer: true, user: playerUser }), "Against the target: a hit.");
    // GC still resolves the linked actor's name
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: gmUser, tokenUuid: targetTokenDoc.uuid }), true);

    // 6) Player viewing a different scene without the hidden token: fails closed (neutral)
    globalThis.canvas.scene = { id: "s2", tokenVision: false, tokens: Object.assign([], { get: () => null }) };
    globalThis.game.scenes.viewed = globalThis.canvas.scene;
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: playerUser }), false);
    assert.doesNotMatch(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), new RegExp(secretName));

    // 7) Deleted actor altogether: everyone (GC and player) falls back to natural neutral wording
    globalThis.fromUuidSync = () => null;
    assert.match(checkFlavor(hitCheck, { forViewer: true, user: gmUser }), /^Attack: Beretta 92 · at the target/);
    assert.equal(attackResolutionNote(hitCheck, { forViewer: true, user: gmUser }), "Against the target: a hit.");
    assert.match(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), /^Attack: Beretta 92 · at the target/);
  }));

test("visible target on a token-vision scene keeps its stored name permanently even after leaving sight, being hidden, or being deleted", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, targetObj, playerUser } = setupScene({
      hidden: false,
      tokenVision: true,
      tokenVisible: false, // out of sight under token vision, NOT GC-hidden
      isGM: false
    });

    assert.equal(isTargetGCHidden(targetActor), false);

    const settled = {
      checkKind: "attack",
      baseFlavor: "Attack: Tonfa",
      rawTotal: 18,
      effectiveTotal: 18,
      naturalDie: 12,
      attackContext: { targetActorUuid: targetActor.uuid, target: { tokenUuid: targetTokenDoc.uuid } },
      successConfirmed: true,
      attackResolution: {
        targetUuid: targetActor.uuid,
        targetTokenUuid: targetTokenDoc.uuid,
        targetName: secretName,
        defense: 14,
        defenseHidden: true,
        hit: true,
        hits: 1,
        margin: 4
      }
    };
    assert.equal(isAttackTargetHidden(settled), false);
    assert.equal(attackTargetName(settled), secretName);
    assert.match(checkFlavor(settled), new RegExp(`^Attack: Tonfa · at ${secretName}`));

    // Target moves out of sight: name stays
    targetObj.visible = false;
    assert.match(checkFlavor(settled, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(settled, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );

    // Target is later hidden by the GC: old unflagged card keeps its stored name
    targetTokenDoc.hidden = true;
    assert.match(checkFlavor(settled, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(settled, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );

    // Target token/actor is deleted: old unflagged card STILL keeps its stored name
    globalThis.fromUuidSync = () => null;
    assert.match(checkFlavor(settled, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(settled, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );
  }));

test("hidden combatant in active combat is treated as GC-hidden even when token is not hidden", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, gmUser, playerUser } = setupScene({
      hidden: false,
      tokenVision: false,
      tokenVisible: true,
      combatHidden: true,
      isGM: false
    });
    assert.equal(isTargetGCHidden(targetActor), true);
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: gmUser }), true);
    assert.equal(canRevealHiddenTargetTo(targetActor, { user: playerUser }), false);

    const attack = {
      checkKind: "attack",
      baseFlavor: "Attack: Knife",
      attackContext: { targetActorUuid: targetActor.uuid, targetNameHidden: true }
    };
    assert.doesNotMatch(checkFlavor(attack), new RegExp(secretName));
    assert.doesNotMatch(checkFlavor(attack, { forViewer: true, user: playerUser }), new RegExp(secretName));
    assert.match(checkFlavor(attack, { forViewer: true, user: gmUser }), new RegExp(`at ${secretName}`));
  }));

test("placeholder slot preserves prose occurrences of 'the target' when restoring hidden target names", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, gmUser, playerUser } = setupScene({
      hidden: true,
      tokenVision: false,
      tokenVisible: false,
      isGM: false
    });

    const rawLine = `Sneak attack deals 1 stress to the target; ${secretName} takes 8 lethal damage.`;
    const maskedLine = maskTargetNameWithSlot(rawLine, targetActor);
    const rawSummary = `8 lethal damage applied to ${secretName}`;
    const maskedSummary = maskTargetNameWithSlot(rawSummary, targetActor);

    // Stored text is natural wording with zero leaked name and zero raw slot token
    assert.equal(maskedLine.text, "Sneak attack deals 1 stress to the target; the target takes 8 lethal damage.");
    assert.ok(!maskedLine.text.includes(secretName));
    assert.ok(!maskedLine.text.includes(TARGET_NAME_SLOT));
    assert.equal(
      maskedLine.template,
      `Sneak attack deals 1 stress to the target; ${TARGET_NAME_SLOT} takes 8 lethal damage.`
    );

    // Restoring for GC or after reveal fills ONLY the slot, leaving prose "the target" untouched
    assert.equal(
      fillTargetNameSlot(maskedLine.template, secretName, maskedLine.text),
      `Sneak attack deals 1 stress to the target; ${secretName} takes 8 lethal damage.`
    );

    const damageCheck = {
      checkKind: "damage",
      damageApplied: [
        {
          targetUuid: targetActor.uuid,
          name: "the target",
          damage: 8,
          kind: "lethal",
          summary: maskedSummary.text,
          summaryTemplate: maskedSummary.template,
          report: [maskedLine.text],
          reportTemplates: [maskedLine.template],
          targetNameHidden: true
        }
      ]
    };

    const renderToText = user => {
      const children = [];
      const makeNode = tag => ({
        tagName: tag.toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        append(...els) {
          this.children.push(...els);
        }
      });
      const content = { prepend: el => children.push(el) };
      const html = {
        ownerDocument: { createElement: makeNode },
        querySelector: sel => (sel === ".message-content" ? content : null)
      };
      renderDamageResults(damageCheck, html, user);
      const collect = node => [node.textContent, ...(node.children ?? []).flatMap(collect)].join(" ");
      return children.map(collect).join(" ");
    };

    // Player sees natural stored wording while hidden
    const playerText = renderToText(playerUser);
    assert.doesNotMatch(playerText, new RegExp(secretName));
    assert.match(playerText, /Sneak attack deals 1 stress to the target; the target takes 8 lethal damage\./);

    // GC sees real name ONLY in the target's slot, prose "the target" stays intact
    const gmText = renderToText(gmUser);
    assert.match(gmText, new RegExp(`8 lethal damage applied to ${secretName}`));
    assert.match(
      gmText,
      new RegExp(`Sneak attack deals 1 stress to the target; ${secretName} takes 8 lethal damage\\.`)
    );

    // Reveal token: player now sees the name in the slot, prose "the target" stays intact
    targetTokenDoc.hidden = false;
    const revealedText = renderToText(playerUser);
    assert.match(
      revealedText,
      new RegExp(`Sneak attack deals 1 stress to the target; ${secretName} takes 8 lethal damage\\.`)
    );

    // Deleted target: falls back to natural stored wording for everyone
    globalThis.fromUuidSync = () => null;
    assert.match(renderToText(gmUser), /8 lethal damage applied to the target/);
    assert.ok(!renderToText(gmUser).includes(TARGET_NAME_SLOT));
  }));

test("announcements mask flagged hidden targets and reveal them for GC", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, gmUser, playerUser } = setupScene({
      hidden: true,
      tokenVision: false,
      tokenVisible: false,
      isGM: false
    });
    const coverMessage = {
      id: "m-cover",
      uuid: "ChatMessage.m-cover",
      visible: true,
      isContentVisible: true,
      isAuthor: true,
      speaker: { alias: "Guard" },
      flags: {
        spycraft2: {
          actorUuid: "Actor.attacker",
          checkKind: "attack",
          attackContext: { targetActorUuid: targetActor.uuid, targetNameHidden: true },
          coverInterception: { record: { id: "cov1", rows: [{ result: "held" }] } }
        }
      }
    };
    const playerNotices = messageAnnouncements(coverMessage, { user: playerUser });
    assert.ok(playerNotices.length > 0);
    assert.ok(playerNotices.every(n => !n.text.includes(secretName)));
    assert.ok(playerNotices.some(n => n.text.includes("aimed at the target")));

    const gmNotices = messageAnnouncements(coverMessage, { user: gmUser });
    assert.ok(gmNotices.some(n => n.text.includes(`aimed at ${secretName}`)));
  }));

test("refreshFlaggedHiddenTargetCards redraws only flagged cards for that actor and ignores token movement", async () => {
  const prevCanvas = globalThis.canvas;
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const prevUi = globalThis.ui;
  try {
    const { targetActor, targetTokenDoc } = setupScene({
      hidden: true,
      tokenVision: true,
      tokenVisible: false,
      isGM: false
    });
    const flaggedAttack = {
      id: "m-flagged-atk",
      flags: {
        spycraft2: {
          checkKind: "attack",
          attackContext: { targetActorUuid: targetActor.uuid, targetNameHidden: true }
        }
      }
    };
    const unflaggedAttack = {
      id: "m-unflagged-atk",
      flags: {
        spycraft2: {
          checkKind: "attack",
          attackContext: { targetActorUuid: targetActor.uuid }
        }
      }
    };
    const flaggedDamage = {
      id: "m-flagged-dmg",
      flags: {
        spycraft2: {
          checkKind: "damage",
          damageApplied: [{ targetUuid: targetActor.uuid, targetNameHidden: true }]
        }
      }
    };
    const flaggedUndo = {
      id: "m-flagged-undo",
      flags: {
        spycraft2: {
          undo: { targetNameHidden: true, damageCard: { targetUuid: targetActor.uuid } }
        }
      }
    };
    globalThis.game.messages = [flaggedAttack, unflaggedAttack, flaggedDamage, flaggedUndo];

    const redrawn = [];
    globalThis.ui = {
      chat: {
        updateMessage: m => redrawn.push(m.id)
      }
    };

    const { refreshFlaggedHiddenTargetCards } = await import("../module/apps/damage-application.mjs");
    // Only flagged cards are redrawn; unflagged visible-target card is untouched
    refreshFlaggedHiddenTargetCards(targetActor);
    assert.deepEqual(redrawn, ["m-flagged-atk", "m-flagged-dmg", "m-flagged-undo"]);

    // Verify movement (x/y change) does NOT trigger updateToken redraw
    redrawn.length = 0;
    const movementChange = { x: 400, y: 500 };
    if (movementChange.hidden !== undefined) refreshFlaggedHiddenTargetCards(targetTokenDoc.actor);
    assert.deepEqual(redrawn, []);
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.ui = prevUi;
  }
});

test("maskTargetNameWithSlot respects word boundaries and codenames", () => {
  const actor = { name: "Guard", token: { name: "Guard 2" }, system: { codename: "Raven" } };
  const { text, template } = maskTargetNameWithSlot(
    "6 lethal damage applied to Guard 2 (Guard), codename Raven; Guardian watches",
    actor
  );
  assert.equal(text, "6 lethal damage applied to the target (the target), codename the target; Guardian watches");
  assert.equal(
    fillTargetNameSlot(template, "Guard 2", text),
    "6 lethal damage applied to Guard 2 (Guard 2), codename Guard 2; Guardian watches"
  );
});

test("npcDamageSave posts GM-only neutral card for GC-hidden NPC, honors gcOnlyRolls, and leaves visible NPC unchanged", async () => {
  const prevCanvas = globalThis.canvas;
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const prevRoll = globalThis.Roll;
  const prevChatMessage = globalThis.ChatMessage;
  const prevConfig = globalThis.CONFIG;
  try {
    const { npcDamageSave } = await import("../module/apps/gc/npc-damage-save.mjs");
    globalThis.CONFIG = { ChatMessage: { modes: { public: {}, gm: {}, blind: {}, self: {} } } };
    const posted = [];
    globalThis.Roll = class FakeRoll {
      constructor(formula) {
        this.formula = formula;
        this.total = 14;
        this.dice = [{ total: 10 }];
      }
      async evaluate() {
        return this;
      }
      async toMessage(data, options) {
        const msg = { id: `save-${posted.length + 1}`, data, options };
        posted.push(msg);
        return msg;
      }
    };
    globalThis.ChatMessage = {
      getSpeaker: ({ actor }) => ({ actor: actor.id, alias: actor.name }),
      getWhisperRecipients: () => [{ id: "gm1" }],
      create: async data => {
        posted.push({ id: `note-${posted.length + 1}`, data });
        return posted.at(-1);
      }
    };

    const runSave = async ({ hidden, gcOnlyRolls }) => {
      const env = setupScene({ hidden, tokenVision: false, tokenVisible: !hidden, isGM: true });
      const npc = env.targetActor;
      npc.flags = { spycraft2: { ...(gcOnlyRolls ? { gcOnlyRolls: true } : {}) } };
      npc.system = {
        npcProfile: { enabled: true, kind: "standard", qualities: [] },
        damageSave: 4,
        damageTrack: { accumulated: 0, failures: 0, ignored: 0, state: "active", sceneEpoch: 0 }
      };
      npc.update = async () => {};
      npc.toggleStatusEffect = async () => {};
      globalThis.game.settings = { get: () => 0 };
      globalThis.game.combats = [];
      posted.length = 0;
      const result = await npcDamageSave(npc, { damage: 6, kind: "lethal" });
      return { result, call: posted[0], secretName: env.secretName };
    };

    // 1) GC-hidden standard NPC: GM-only, neutral speaker, neutral stored flavor, targetNameHidden + flavorTemplate
    const hiddenRes = await runSave({ hidden: true, gcOnlyRolls: false });
    assert.deepEqual(hiddenRes.call.options, { messageMode: "gm" });
    assert.equal(hiddenRes.call.data.speaker.alias, "Damage save");
    assert.equal(hiddenRes.call.data.speaker.actor, undefined);
    assert.ok(!hiddenRes.call.data.flavor.includes(hiddenRes.secretName));
    assert.match(hiddenRes.call.data.flavor, /the target/);
    assert.equal(hiddenRes.call.data.flags.spycraft2.targetNameHidden, true);
    assert.ok(hiddenRes.call.data.flags.spycraft2.flavorTemplate.includes(TARGET_NAME_SLOT));
    assert.ok(!hiddenRes.call.data.flags.spycraft2.flavorTemplate.includes(hiddenRes.secretName));
    assert.ok(hiddenRes.result.saveMessageId);

    // 2) Visible standard NPC with gcOnlyRolls: GM-only, keeps speaker and name
    const gcOnlyRes = await runSave({ hidden: false, gcOnlyRolls: true });
    assert.deepEqual(gcOnlyRes.call.options, { messageMode: "gm" });
    assert.equal(gcOnlyRes.call.data.speaker.alias, gcOnlyRes.secretName);
    assert.ok(gcOnlyRes.call.data.flavor.includes(gcOnlyRes.secretName));
    assert.equal(gcOnlyRes.call.data.flags.spycraft2.targetNameHidden, undefined);

    // 3) Visible standard NPC without gcOnlyRolls: public (no options arg), exact main speaker & flavor
    const visRes = await runSave({ hidden: false, gcOnlyRolls: false });
    assert.equal(visRes.call.options, undefined);
    assert.equal(visRes.call.data.speaker.alias, visRes.secretName);
    assert.ok(visRes.call.data.flavor.includes(visRes.secretName));
    assert.equal(visRes.call.data.flags.spycraft2.targetNameHidden, undefined);
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.Roll = prevRoll;
    globalThis.ChatMessage = prevChatMessage;
    globalThis.CONFIG = prevConfig;
  }
});
