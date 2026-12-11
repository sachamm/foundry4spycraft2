import test from "node:test";
import assert from "node:assert/strict";
import { characterName, combatantName } from "../module/rules/token-numbers.mjs";
import {
  tokenNumber,
  numberedName,
  tokenNumberUpdates,
  numberedTokenClass,
  installTokenNumbers
} from "../module/apps/token-labels.mjs";

test("an agent with a code name is called by it on cards, buttons and rows (XG2-10)", () => {
  const vector = {
    type: "agent",
    name: "Inez Duarte",
    system: { codename: " Vector " },
    token: { name: "Vector (Inez Duarte)", flags: {} }
  };
  assert.equal(characterName(vector), "Vector");
  assert.equal(combatantName({ name: "Vector (Inez Duarte)", actor: vector }), "Vector");
  // No code name, or not an agent: the token's name as before.
  const plain = { ...vector, system: { codename: "" } };
  assert.equal(characterName(plain), "Vector (Inez Duarte)");
  assert.equal(characterName({ ...vector, type: "npc" }), "Vector (Inez Duarte)");
});

test("character labels keep the scene name and number before and after canvas load", () => {
  const before = { canvas: globalThis.canvas, game: globalThis.game };
  const scene = { tokens: [] };
  const token = {
    id: "token",
    actorId: "actor",
    documentName: "Token",
    name: "Lookout",
    parent: scene,
    flags: { spycraft2: { tokenNumber: 4, tokenNumberName: "Lookout" } }
  };
  scene.tokens.push(token);
  const actor = { id: "actor", name: "Security guard", getActiveTokens: () => [] };
  try {
    globalThis.canvas = null;
    globalThis.game = { scenes: { viewed: scene } };
    assert.equal(characterName(actor), "Lookout #4");
    actor.getActiveTokens = () => [{ document: token }];
    globalThis.canvas = { scene };
    assert.equal(characterName(actor), "Lookout #4");
    actor.token = { ...token, name: "Specific lookout", flags: {} };
    assert.equal(characterName(actor), "Specific lookout");
    assert.equal(characterName({ name: "Off scene" }), "Off scene");
    assert.equal(characterName(null), "");
  } finally {
    Object.assign(globalThis, before);
  }
});

class CoreToken {
  constructor(document) {
    this.document = document;
    this.nameplate = { text: "", visible: false };
  }
  _refreshNameplate() {
    this.nameplate.text = this.document.name;
  }
}
test("native nameplate-only refreshes use the same stable number as lists without changing visibility", () => {
  const scene = { tokens: [] };
  const a = {
    documentName: "Token",
    id: "a",
    name: "Guard",
    parent: scene,
    flags: { spycraft2: { tokenNumber: 1, tokenNumberName: "Guard" } }
  };
  const b = { ...a, id: "b", flags: { spycraft2: { tokenNumber: 2, tokenNumberName: "Guard" } } };
  scene.tokens.push(a, b);
  const token = new (numberedTokenClass(CoreToken))(b);
  token._refreshNameplate();
  token._refreshNameplate();
  assert.equal(token.nameplate.text, numberedName(b.name, b));
  assert.equal(token.nameplate.text, "Guard #2");
  assert.equal(token.nameplate.visible, false);
  scene.tokens.splice(0, 1);
  token._refreshNameplate();
  assert.equal(token.nameplate.text, "Guard #2", "existing cards can still identify the last token");
  b.name = "Named guard";
  token._refreshNameplate();
  assert.equal(token.nameplate.text, "Named guard");
});

test("number writes and token creation, rename or deletion refresh the scene's nameplates", async t => {
  const original = { game: globalThis.game, Hooks: globalThis.Hooks, CONFIG: globalThis.CONFIG };
  t.after(() => Object.assign(globalThis, original));
  const hooks = {},
    refreshes = [],
    updates = [];
  globalThis.CONFIG = { Token: { objectClass: CoreToken } };
  globalThis.game = { user: { id: "gc", isGM: true }, users: { activeGM: { id: "gc" } } };
  globalThis.Hooks = { on: (name, fn) => (hooks[name] = fn) };
  const scene = {
    tokens: [],
    async updateEmbeddedDocuments(_kind, rows) {
      updates.push(rows);
      for (const row of rows) {
        const token = scene.tokens.find(token => token.id === row._id);
        token.flags = {
          spycraft2: {
            tokenNumber: row["flags.spycraft2.tokenNumber"],
            tokenNumberName: row["flags.spycraft2.tokenNumberName"]
          }
        };
      }
    }
  };
  const make = id => ({
    documentName: "Token",
    id,
    name: "Guard",
    parent: scene,
    object: { renderFlags: { set: flags => refreshes.push([id, flags]) } }
  });
  const a = make("a"),
    b = make("b");
  scene.tokens.push(a, b);
  installTokenNumbers();
  assert.notEqual(CONFIG.Token.objectClass, CoreToken);
  await hooks.createToken(b);
  assert.equal(updates.length, 1);
  assert.ok(refreshes.some(([id]) => id === "a"));
  refreshes.length = 0;
  hooks.updateToken(a, { flags: { spycraft2: { tokenNumber: 1 } } });
  assert.equal(refreshes.length, 2);
  scene.tokens.splice(1, 1);
  hooks.deleteToken(b);
  assert.equal(refreshes.at(-1)[0], "a");
  a.name = "Named guard";
  refreshes.length = 0;
  await hooks.updateToken(a, { name: a.name });
  assert.ok(refreshes.length > 0);
  assert.equal(tokenNumber(a), "");
  game.user = { id: "player", isGM: false };
  await hooks.createToken(b);
  assert.equal(updates.length, 1, "players never write scene number flags");
});

test("tokens sharing a name keep one number by token id, whatever order a list uses", () => {
  const scene = { tokens: [] };
  const token = (id, name) => ({ documentName: "Token", id, name, parent: scene });
  const b = token("bbb", "Mercenary"),
    a = token("aaa", "Mercenary"),
    lone = token("ccc", "Guard");
  scene.tokens.push(b, lone, a);
  assert.equal(tokenNumber(a), "#1");
  assert.equal(tokenNumber(b), "#2");
  assert.equal(tokenNumber({ token: b }), "#2");
  assert.equal(tokenNumber(lone), "");
  assert.equal(numberedName("Mercenary", a), "Mercenary #1");
  assert.equal(numberedName("Guard", lone), "Guard");
  assert.equal(tokenNumber(null), "");
});

test("a token placed later takes the next number and never renumbers the earlier ones", () => {
  const scene = { tokens: [] };
  const token = (id, name, createdTime) => ({
    documentName: "Token",
    id,
    name,
    parent: scene,
    _stats: { createdTime }
  });
  const first = token("zzz", "Guard", 100),
    second = token("mmm", "Guard", 200);
  scene.tokens.push(first, second);
  assert.equal(tokenNumber(first), "#1");
  const third = token("aaa", "Guard", 300);
  scene.tokens.push(third);
  assert.equal(tokenNumber(first), "#1");
  assert.equal(tokenNumber(second), "#2");
  assert.equal(tokenNumber(third), "#3");
});

test("a stored token number holds when another of the name leaves, and new tokens number on from the highest", () => {
  const scene = { tokens: [] };
  const token = (id, createdTime, n) => ({
    documentName: "Token",
    id,
    name: "Guard",
    parent: scene,
    _stats: { createdTime },
    flags: n ? { spycraft2: { tokenNumber: n } } : {}
  });
  const one = token("a", 1, 1),
    two = token("b", 2, 2),
    three = token("c", 3, 3);
  scene.tokens.push(one, two, three);
  scene.tokens.splice(0, 1);
  assert.equal(tokenNumber(two), "#2");
  assert.equal(tokenNumber(three), "#3");
  const fresh = token("d", 4);
  scene.tokens.push(fresh);
  assert.equal(tokenNumber(fresh), "#4");
  assert.deepEqual(
    tokenNumberUpdates(fresh).find(update => update._id === "d"),
    { _id: "d", "flags.spycraft2.tokenNumber": 4, "flags.spycraft2.tokenNumberName": "Guard" }
  );
});

test("a token renamed into a group takes a fresh number and never displaces a member's", () => {
  const scene = { tokens: [] };
  const token = (id, name, createdTime, n, under = name) => ({
    documentName: "Token",
    id,
    name,
    parent: scene,
    _stats: { createdTime },
    flags: { spycraft2: { tokenNumber: n, tokenNumberName: under } }
  });
  // Numbered #1 as a Guard, placed first, and now renamed Thug.
  const renamed = token("a", "Thug", 1, 1, "Guard"),
    thugOne = token("b", "Thug", 2, 1),
    thugTwo = token("c", "Thug", 3, 2);
  scene.tokens.push(renamed, thugOne, thugTwo);
  assert.equal(tokenNumber(thugOne), "#1");
  assert.equal(tokenNumber(thugTwo), "#2");
  assert.equal(tokenNumber(renamed), "#3");
});
