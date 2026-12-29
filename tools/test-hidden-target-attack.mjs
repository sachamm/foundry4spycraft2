/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { checkFlavor, attackTargetName } from "../module/rules/outcomes.mjs";
import { attackResolutionNote } from "../module/rules/damage-application.mjs";
import {
  canUserSeeTarget,
  targetNameVisibleToAllPlayers,
  maskTargetName,
  unmaskTargetName
} from "../module/rules/target-visibility.mjs";
import { messageAnnouncements } from "../module/announcements.mjs";
import { renderDamageResults } from "../module/rolls/damage-results.mjs";

function setupScene({
  hidden = false,
  tokenVision = false,
  tokenVisible = true,
  canvasReady = true,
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
  const secondPlayer = { id: "p2", isGM: false, active: true };

  globalThis.canvas = {
    ready: canvasReady,
    visibility: { tokenVision },
    scene
  };
  globalThis.game = {
    user: isGM ? gmUser : playerUser,
    users: [gmUser, playerUser, secondPlayer],
    scenes: { viewed: scene, active: scene, get: id => (id === "s1" ? scene : null) },
    combat: combatHidden
      ? {
          scene,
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
  return { secretName, targetActor, targetTokenDoc, targetObj, scene, gmUser, playerUser, secondPlayer };
}

function withCleanGlobals(fn) {
  const prevCanvas = globalThis.canvas;
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  try {
    return fn();
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
  }
}

test("hidden NPC token stores neutral flavor and omits name before and after Resolve (hit and miss)", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, gmUser, playerUser } = setupScene({
      hidden: true,
      tokenVision: false,
      tokenVisible: false,
      isGM: true
    });

    assert.equal(targetNameVisibleToAllPlayers(targetActor), false);
    assert.equal(canUserSeeTarget(targetActor, { user: gmUser }), true);
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), false);

    // 1) Pending (before Resolve)
    const pending = {
      checkKind: "attack",
      baseFlavor: "Attack: Beretta 92",
      rawTotal: 19,
      effectiveTotal: 19,
      naturalDie: 13,
      attackContext: {
        targetActorUuid: targetActor.uuid,
        target: { tokenUuid: targetTokenDoc.uuid }
      }
    };
    const storedPending = checkFlavor(pending);
    assert.doesNotMatch(storedPending, new RegExp(secretName));
    assert.match(storedPending, /^Attack: Beretta 92 · at the target/);

    // Viewer rendering: GC sees name, player sees neutral phrase
    assert.match(checkFlavor(pending, { forViewer: true, user: gmUser }), new RegExp(`at ${secretName}`));
    const playerPending = checkFlavor(pending, { forViewer: true, user: playerUser });
    assert.doesNotMatch(playerPending, new RegExp(secretName));
    assert.match(playerPending, /^Attack: Beretta 92 · at the target/);

    // 2) Resolved hit (no targetName stored in attackResolution)
    const hitCheck = {
      ...pending,
      successConfirmed: true,
      attackResolution: {
        targetUuid: targetActor.uuid,
        targetTokenUuid: targetTokenDoc.uuid,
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

    // 3) Resolved miss (no targetName stored in attackResolution)
    const missCheck = {
      ...pending,
      rawTotal: 9,
      effectiveTotal: 9,
      successConfirmed: false,
      attackResolution: {
        targetUuid: targetActor.uuid,
        targetTokenUuid: targetTokenDoc.uuid,
        defense: 15,
        defenseHidden: true,
        hit: false,
        hits: 0,
        margin: -6
      }
    };
    const storedMiss = checkFlavor(missCheck);
    assert.doesNotMatch(storedMiss, new RegExp(secretName));
    assert.match(storedMiss, /Against the target: a miss\./);
    assert.match(
      attackResolutionNote(missCheck, { forViewer: true, user: gmUser }),
      new RegExp(`Against ${secretName}: a miss\\.`)
    );
    assert.equal(attackResolutionNote(missCheck, { forViewer: true, user: playerUser }), "Against the target: a miss.");

    // 4) Reveal token: non-seeing player now sees the name on redraw
    targetTokenDoc.hidden = false;
    targetTokenDoc.object.visible = true;
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), true);
    assert.match(checkFlavor(hitCheck, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
    assert.match(
      attackResolutionNote(hitCheck, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );
    assert.match(
      attackResolutionNote(missCheck, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a miss\\.`)
    );
  }));

test("token-vision scene stores neutral flavor and lets seeing player and GC see name while non-seeing player does not", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, targetObj, gmUser, playerUser } = setupScene({
      hidden: false,
      tokenVision: true,
      tokenVisible: false,
      isGM: false
    });

    // Under token vision, non-owner target name is never stored in shared document
    assert.equal(targetNameVisibleToAllPlayers(targetActor), false);

    const attack = {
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
        defense: 14,
        defenseHidden: true,
        hit: true,
        hits: 1,
        margin: 4
      }
    };

    // Stored flavor is neutral
    const stored = checkFlavor(attack);
    assert.doesNotMatch(stored, new RegExp(secretName));
    assert.match(stored, /Attack: Tonfa · at the target/);

    // Non-seeing player (obj.visible === false) sees neutral phrase
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), false);
    assert.doesNotMatch(checkFlavor(attack, { forViewer: true, user: playerUser }), new RegExp(secretName));

    // Seeing player (obj.visible === true) sees the target's name
    targetObj.visible = true;
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), true);
    assert.match(
      checkFlavor(attack, { forViewer: true, user: playerUser }),
      new RegExp(`Attack: Tonfa · at ${secretName}`)
    );
    assert.match(
      attackResolutionNote(attack, { forViewer: true, user: playerUser }),
      new RegExp(`Against ${secretName}: a hit\\.`)
    );

    // GC always sees the name even when obj.visible is false
    targetObj.visible = false;
    assert.equal(canUserSeeTarget(targetActor, { user: gmUser }), true);
    assert.match(
      checkFlavor(attack, { forViewer: true, user: gmUser }),
      new RegExp(`Attack: Tonfa · at ${secretName}`)
    );

    // Reload before canvasReady on a token-vision scene hides name from non-GC player until canvasReady
    targetObj.visible = true;
    globalThis.canvas.ready = false;
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), false);
    assert.doesNotMatch(checkFlavor(attack, { forViewer: true, user: playerUser }), new RegExp(secretName));
    globalThis.canvas.ready = true;
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), true);
    assert.match(checkFlavor(attack, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
  }));

test("visible target on non-token-vision scene keeps stored name unchanged", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc } = setupScene({
      hidden: false,
      tokenVision: false,
      tokenVisible: true,
      isGM: true
    });
    assert.equal(targetNameVisibleToAllPlayers(targetActor), true);
    const attack = {
      checkKind: "attack",
      baseFlavor: "Attack: Beretta 92",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { targetActorUuid: targetActor.uuid, target: { tokenUuid: targetTokenDoc.uuid } }
    };
    assert.equal(attackTargetName(attack), secretName);
    assert.match(checkFlavor(attack), new RegExp(`^Attack: Beretta 92 · at ${secretName}`));
  }));

test("hidden combatant masks target name from players even when token is not hidden", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, gmUser, playerUser } = setupScene({
      hidden: false,
      tokenVision: false,
      tokenVisible: true,
      combatHidden: true,
      isGM: false
    });
    assert.equal(targetNameVisibleToAllPlayers(targetActor), false);
    assert.equal(canUserSeeTarget(targetActor, { user: gmUser }), true);
    assert.equal(canUserSeeTarget(targetActor, { user: playerUser }), false);

    const attack = {
      checkKind: "attack",
      baseFlavor: "Attack: Knife",
      attackContext: { targetActorUuid: targetActor.uuid }
    };
    assert.doesNotMatch(checkFlavor(attack), new RegExp(secretName));
    assert.doesNotMatch(checkFlavor(attack, { forViewer: true, user: playerUser }), new RegExp(secretName));
    assert.match(checkFlavor(attack, { forViewer: true, user: gmUser }), new RegExp(`at ${secretName}`));
  }));

test("renderDamageResults and announcements mask hidden target names for non-seeing players and show them to GC/seeing players", () =>
  withCleanGlobals(() => {
    const { secretName, targetActor, targetTokenDoc, gmUser, playerUser } = setupScene({
      hidden: true,
      tokenVision: false,
      tokenVisible: false,
      isGM: false
    });

    const damageCheck = {
      checkKind: "damage",
      damageApplied: [
        {
          targetUuid: targetActor.uuid,
          name: "the target",
          damage: 8,
          kind: "lethal",
          summary: "8 lethal damage applied to the target",
          report: ["the target takes 8 lethal damage."],
          targetNameHidden: true
        }
      ]
    };

    const renderToText = user => {
      const children = [];
      const makeNode = tag => {
        const node = {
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
        };
        return node;
      };
      const doc = { createElement: makeNode };
      const content = {
        prepend(el) {
          children.push(el);
        }
      };
      const html = {
        ownerDocument: doc,
        querySelector: sel => (sel === ".message-content" ? content : null)
      };
      renderDamageResults(damageCheck, html, user);
      const collect = node => [node.textContent, ...(node.children ?? []).flatMap(collect)].join(" ");
      return children.map(collect).join(" ");
    };

    const playerText = renderToText(playerUser);
    assert.doesNotMatch(playerText, new RegExp(secretName));
    assert.match(playerText, /8 lethal damage applied to the target/);

    const gmText = renderToText(gmUser);
    assert.match(gmText, new RegExp(`8 lethal damage applied to ${secretName}`));
    assert.match(gmText, new RegExp(`${secretName} takes 8 lethal damage\\.`));

    // Reveal token: player now sees the name on redraw
    targetTokenDoc.hidden = false;
    targetTokenDoc.object.visible = true;
    const revealedPlayerText = renderToText(playerUser);
    assert.match(revealedPlayerText, new RegExp(`8 lethal damage applied to ${secretName}`));

    // Re-hide and verify cover-held announcement does not leak hidden target name
    targetTokenDoc.hidden = true;
    targetTokenDoc.object.visible = false;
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
          attackContext: { targetActorUuid: targetActor.uuid },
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

test("maskTargetName and unmaskTargetName handle full, base, codename and word boundaries cleanly", () => {
  const actor = { name: "Guard", token: { name: "Guard 2" }, system: { codename: "Raven" } };
  const masked = maskTargetName("6 lethal damage applied to Guard 2 (Guard), codename Raven; Guardian watches", actor);
  assert.equal(masked, "6 lethal damage applied to the target (the target), codename the target; Guardian watches");
  assert.equal(
    unmaskTargetName("6 lethal damage applied to the target", "Guard 2"),
    "6 lethal damage applied to Guard 2"
  );
});

test("refreshVisibleTargetCards redraws cards rendered before canvasReady so seeing players get the name once vision loads", async () => {
  const prevCanvas = globalThis.canvas;
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const prevDocument = globalThis.document;
  const prevUi = globalThis.ui;
  try {
    const { secretName, targetActor, targetTokenDoc, playerUser } = setupScene({
      hidden: false,
      tokenVision: true,
      tokenVisible: true,
      canvasReady: false,
      isGM: false
    });
    const attackCheck = {
      checkKind: "attack",
      actorUuid: "Actor.attacker",
      baseFlavor: "Attack: Beretta 92",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { targetActorUuid: targetActor.uuid, target: { tokenUuid: targetTokenDoc.uuid } }
    };
    const msg = {
      id: "m-reload",
      uuid: "ChatMessage.m-reload",
      flavor: checkFlavor(attackCheck),
      flags: { spycraft2: attackCheck }
    };
    globalThis.game.messages = new Map([[msg.id, msg]]);
    globalThis.document = {
      querySelectorAll: () => [{ dataset: { messageId: msg.id } }]
    };

    // Before canvasReady: seeing player gets neutral wording
    assert.doesNotMatch(checkFlavor(attackCheck, { forViewer: true, user: playerUser }), new RegExp(secretName));

    // Once canvasReady fires, refreshVisibleTargetCards triggers ui.chat.updateMessage(msg)
    const redrawn = [];
    globalThis.ui = {
      chat: {
        updateMessage: m => {
          redrawn.push(m.id);
        }
      }
    };
    globalThis.canvas.ready = true;
    const { refreshVisibleTargetCards } = await import("../module/apps/damage-application.mjs");
    refreshVisibleTargetCards({ delayMs: 0 });
    assert.deepEqual(redrawn, [msg.id]);
    assert.match(checkFlavor(attackCheck, { forViewer: true, user: playerUser }), new RegExp(`at ${secretName}`));
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.document = prevDocument;
    globalThis.ui = prevUi;
  }
});
