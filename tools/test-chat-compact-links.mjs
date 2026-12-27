/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { compactChatCard, resolveVisibleCardToken, wireCardTokenLink } from "../module/rolls/chat-compact.mjs";

function makeElement() {
  const listeners = new Map();
  const classes = new Set();
  const attrs = new Map();
  return {
    tagName: "SPAN",
    tabIndex: -1,
    dataset: {},
    getAttribute: k => attrs.get(k) ?? null,
    setAttribute: (k, v) => attrs.set(k, v),
    classList: {
      add: name => classes.add(name),
      has: name => classes.has(name)
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    emit(type, event = {}) {
      listeners.get(type)?.(event);
    }
  };
}

test("chat-to-canvas token resolution is noCanvas-safe and strictly visibility-gated for players", () => {
  const prevCanvas = globalThis.canvas,
    prevGame = globalThis.game;
  try {
    globalThis.canvas = { ready: false, scene: null };
    globalThis.game = { user: { isGM: false } };
    assert.equal(resolveVisibleCardToken({ tokenUuid: "Scene.s1.Token.t1" }), null);

    const hiddenObj = { visible: false, center: { x: 100, y: 100 } };
    const unseenObj = { visible: false, center: { x: 200, y: 200 } };
    const visibleObj = {
      visible: true,
      center: { x: 300, y: 400 },
      hovered: false,
      _onHoverIn() {
        this.hovered = true;
      },
      _onHoverOut() {
        this.hovered = false;
      }
    };
    const tokens = [
      { id: "t-hidden", uuid: "Scene.s1.Token.t-hidden", hidden: true, actor: { uuid: "Actor.a1" }, object: hiddenObj },
      {
        id: "t-unseen",
        uuid: "Scene.s1.Token.t-unseen",
        hidden: false,
        actor: { uuid: "Actor.a2" },
        object: unseenObj
      },
      { id: "t-vis", uuid: "Scene.s1.Token.t-vis", hidden: false, actor: { uuid: "Actor.a3" }, object: visibleObj }
    ];
    let pannedTo = null;
    globalThis.canvas = {
      ready: true,
      visibility: { tokenVision: true },
      scene: {
        id: "s1",
        tokenVision: true,
        tokens: Object.assign(tokens, { get: id => tokens.find(t => t.id === id) })
      },
      animatePan(target) {
        pannedTo = target;
      }
    };

    // Player cannot resolve hidden or out-of-sight tokens, even by UUID or actor UUID.
    assert.equal(resolveVisibleCardToken({ tokenUuid: "Scene.s1.Token.t-hidden" }), null);
    assert.equal(resolveVisibleCardToken({ tokenUuid: "Scene.s1.Token.t-unseen" }), null);
    assert.equal(resolveVisibleCardToken({ sceneId: "s2", tokenId: "t-vis" }), null);
    assert.equal(resolveVisibleCardToken({ tokenUuid: "Scene.s1.Token.t-vis" }), visibleObj);

    // Wiring hover & click pans and highlights only while the token remains visible.
    const el = makeElement();
    assert.equal(wireCardTokenLink(el, { tokenUuid: "Scene.s1.Token.t-vis" }), true);
    assert.equal(el.classList.has("sc2-card-token-link"), true);
    assert.equal(el.tabIndex, 0);
    assert.equal(el.getAttribute("role"), "button");
    el.emit("pointerenter");
    assert.equal(visibleObj.hovered, true);
    // Even if the token becomes hidden while hovered, pointerleave still clears the hover highlight.
    tokens[2].hidden = true;
    visibleObj.visible = false;
    el.emit("pointerleave");
    assert.equal(visibleObj.hovered, false);
    // Restore visibility to verify click-to-pan, then hide again to verify pan is blocked.
    tokens[2].hidden = false;
    visibleObj.visible = true;
    el.emit("click", { preventDefault() {} });
    assert.deepEqual(pannedTo, { x: 300, y: 400, duration: 250 });

    // If the token becomes hidden after render, hover and pan stop immediately.
    pannedTo = null;
    tokens[2].hidden = true;
    visibleObj.visible = false;
    el.emit("pointerenter");
    assert.equal(visibleObj.hovered, false);
    el.emit("click", { preventDefault() {} });
    assert.equal(pannedTo, null);

    // GM can still locate hidden tokens on the viewed scene.
    globalThis.game = { user: { isGM: true } };
    assert.equal(resolveVisibleCardToken({ tokenUuid: "Scene.s1.Token.t-hidden" }), hiddenObj);
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
  }
});

test("compactChatCard wires target chips from unresolved attackContext and linked sourceAttack flags and masks private names", () => {
  const prevCanvas = globalThis.canvas,
    prevGame = globalThis.game,
    prevConst = globalThis.CONST;
  try {
    globalThis.CONST = { TOKEN_DISPLAY_MODES: { NONE: 0, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 } };
    const tgtObj = {
      visible: true,
      name: "Secret Sniper",
      center: { x: 150, y: 250 },
      document: { name: "Secret Sniper", displayName: 20 },
      actor: { uuid: "Actor.sniper", isOwner: false }
    };
    const tokens = [
      {
        id: "t-sniper",
        uuid: "Scene.s1.Token.t-sniper",
        hidden: false,
        actor: tgtObj.actor,
        object: tgtObj
      }
    ];
    globalThis.game = { user: { isGM: false } };
    globalThis.canvas = {
      ready: true,
      visibility: { tokenVision: false },
      scene: {
        id: "s1",
        tokenVision: false,
        tokens: Object.assign(tokens, { get: id => tokens.find(t => t.id === id) })
      }
    };
    const makeCardHtml = () => {
      const appended = [];
      const doc = {
        createElement: tag => {
          const el = makeElement();
          el.tagName = tag.toUpperCase();
          el.textContent = "";
          return el;
        }
      };
      const header = {
        ownerDocument: doc,
        querySelector: sel => (sel === ".sc2-card-target-chip" ? (appended[0] ?? null) : null),
        append: el => appended.push(el),
        insertBefore: el => appended.push(el)
      };
      return {
        appended,
        html: {
          querySelector: sel => (sel === ".message-header" ? header : null)
        }
      };
    };

    // Unresolved attack card reading attackContext.targetActorUuid masks private token name.
    const unresolved = makeCardHtml();
    compactChatCard(
      {
        speaker: {},
        flags: { spycraft2: { checkKind: "attack", attackContext: { targetActorUuid: "Actor.sniper" } } }
      },
      unresolved.html
    );
    assert.equal(unresolved.appended.length, 1);
    assert.equal(unresolved.appended[0].textContent, "→ Target");

    // Linked damage card reading sourceAttack.targetUuid exposes public nameplate when displayName is ALWAYS.
    tgtObj.document.displayName = 50;
    const damage = makeCardHtml();
    compactChatCard(
      {
        speaker: {},
        flags: { spycraft2: { checkKind: "damage", sourceAttack: { targetUuid: "Actor.sniper" } } }
      },
      damage.html
    );
    assert.equal(damage.appended.length, 1);
    assert.equal(damage.appended[0].textContent, "→ Secret Sniper");
  } finally {
    globalThis.canvas = prevCanvas;
    globalThis.game = prevGame;
    globalThis.CONST = prevConst;
  }
});
