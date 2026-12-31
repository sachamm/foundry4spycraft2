import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SPYCRAFT } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const enStrings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
function foundryLocalize(key) {
  let node = enStrings;
  for (const part of key.split(".")) node = node?.[part];
  return typeof node === "string" ? node : key;
}

const notices = [];
const made = [];
const assigned = [];

globalThis.ui = {
  notifications: {
    info: text => notices.push(["info", text]),
    warn: text => notices.push(["warn", text]),
    error: text => notices.push(["error", text])
  }
};
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() {} };
globalThis.CONFIG = {
  SPYCRAFT,
  statusEffects: []
};
globalThis.ChatMessage = {
  create: async data => data,
  getSpeaker: ({ actor }) => ({ alias: actor?.name })
};
globalThis.foundry = {
  utils: {
    escapeHTML,
    randomID: () => "rid1234567890"
  },
  applications: {
    api: {
      DialogV2: {
        confirm: async () => true
      }
    }
  }
};
globalThis.Macro = {
  create: async data => {
    made.push(data);
    return data;
  }
};

function makeWeapon(id, name, parent, overrides = {}) {
  return {
    id,
    uuid: `${parent.uuid}.Item.${id}`,
    type: "weapon",
    name,
    img: `${id}.webp`,
    parent,
    system: { carried: true, equipped: true, sort: 0, ...overrides.system },
    toDragData() {
      return { type: "Item", uuid: this.uuid };
    },
    ...overrides
  };
}

function makeCollection(entries = []) {
  const map = new Map(entries.map(item => [item.id, item]));
  map[Symbol.iterator] = () => map.values();
  map.filter = fn => [...map.values()].filter(fn);
  map.find = fn => [...map.values()].find(fn);
  Object.defineProperty(map, "contents", { get: () => [...map.values()] });
  return map;
}

function makeActor(id, name, overrides = {}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    documentName: "Actor",
    type: "agent",
    name,
    isOwner: true,
    statuses: new Set(),
    system: { conditionContext: {}, skillTotals: { notice: { name: "Notice" } } },
    items: makeCollection(),
    participatingCombat: null,
    weaponAttack: () => ({ trained: true }),
    rollAttack: async () => null,
    rollDamage: async () => null,
    rollSkill: async () => null,
    rollSave: async () => null,
    rollAbility: async () => null,
    rollKnowledge: async () => null,
    ...overrides
  };
  return actor;
}

function makeCombatant(id, actor, combat, { used = 0, isDefeated = false, readiedTriggered = null } = {}) {
  return {
    id,
    actor,
    parent: combat,
    combat,
    isOwner: actor.isOwner,
    isDefeated,
    tokenId: `tok-${id}`,
    token: { id: `tok-${id}`, actor },
    flags: {
      spycraft2: {
        actions: { round: combat.round, used },
        ...(readiedTriggered ? { readiedTriggered } : {})
      }
    }
  };
}

function makeElement(attrs = {}, { text = "", parent = null } = {}) {
  const listeners = new Map();
  const dataset = { ...attrs };
  const el = {
    dataset,
    draggable: false,
    textContent: text,
    parent,
    closest(selector) {
      if (selector === "[data-item-id]") {
        let cur = el;
        while (cur) {
          if (cur.dataset?.itemId) return cur;
          cur = cur.parent;
        }
      }
      return null;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    triggerDrag() {
      const store = {};
      let stopped = false;
      listeners.get("dragstart")?.({
        stopPropagation() {
          stopped = true;
        },
        dataTransfer: {
          setData(k, v) {
            store[k] = v;
          }
        }
      });
      return { payload: store["text/plain"] ? JSON.parse(store["text/plain"]) : null, stopped };
    }
  };
  return el;
}

globalThis.game = {
  user: {
    id: "pat",
    isGM: false,
    character: null,
    assignHotbarMacro: async (m, slot) => assigned.push([m.name, slot])
  },
  users: [],
  actors: [],
  combats: new Map(),
  combat: null,
  macros: [],
  i18n: { localize: foundryLocalize, lang: "en" },
  settings: { get: () => false },
  keybindings: { register() {}, get: () => [] }
};
globalThis.canvas = { tokens: { controlled: [] } };
globalThis.fromUuidSync = () => null;
globalThis.fromUuid = async () => null;

const { registerKeybindings, resolveWeaponShortcutTarget, actingWeapon } =
  await import("../module/apps/keybindings.mjs");
const { enableHotbarDrag, installHotbar, onHotbarDrop, rollFromMacro } = await import("../module/apps/hotbar.mjs");

test("Alt+1 and Alt+2 register as one shared binding for GC and players with existing IDs", () => {
  const registered = new Map();
  const prevDoc = globalThis.document;
  globalThis.document = { addEventListener() {} };
  game.keybindings = {
    register(scope, id, cfg) {
      registered.set(`${scope}.${id}`, cfg);
    },
    get: () => []
  };
  try {
    registerKeybindings({ openConsole() {} });
    for (const n of [1, 2]) {
      const entry = registered.get(`spycraft2.actingWeapon${n}`);
      assert.ok(entry, `actingWeapon${n} registered`);
      assert.equal(entry.restricted, false, `actingWeapon${n} is shared with players`);
      assert.deepEqual(entry.editable, [{ key: `Digit${n}`, modifiers: ["Alt"] }]);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test("resolveWeaponShortcutTarget keeps acting combatant for GC and follows player priority with ambiguity refusal", () => {
  const a1 = makeActor("a1", "Vector");
  const a2 = makeActor("a2", "Cipher");
  const npc = makeActor("n1", "Guard", { type: "npc", isOwner: false });

  // GC: acting combatant when fight is started, plain refusal when not.
  const fight = { id: "c1", started: true, round: 1, turn: 0, combatants: makeCollection() };
  const cNpc = makeCombatant("cn1", npc, fight);
  fight.combatants.set(cNpc.id, cNpc);
  fight.combatant = cNpc;
  assert.equal(resolveWeaponShortcutTarget({ user: { isGM: true }, combat: fight }).actor, npc);
  const noFight = resolveWeaponShortcutTarget({ user: { isGM: true }, combat: null });
  assert.equal(noFight.actor, null);
  assert.match(noFight.reason, /No fight is running/);

  // Player priority 1: acting owned agent beats controlled tokens and assigned agent.
  const c1 = makeCombatant("c1", a1, fight);
  fight.combatants.set(c1.id, c1);
  fight.combatant = c1;
  const p1 = resolveWeaponShortcutTarget({
    user: { isGM: false, character: a2 },
    combat: fight,
    combats: [fight],
    controlledTokens: [{ actor: a2 }, { actor: a1 }],
    actors: [a1, a2]
  });
  assert.equal(p1.actor, a1);
  assert.equal(p1.combatant, c1);

  // Player priority 1 ambiguity: two acting owned agents in two fights.
  const fight2 = { id: "c2", started: true, round: 1, turn: 0, combatants: makeCollection() };
  const c2 = makeCombatant("c2", a2, fight2);
  fight2.combatants.set(c2.id, c2);
  fight2.combatant = c2;
  const ambigFight = resolveWeaponShortcutTarget({
    user: { isGM: false, character: a1 },
    combat: null,
    combats: [fight, fight2],
    actors: [a1, a2]
  });
  assert.equal(ambigFight.actor, null);
  assert.match(ambigFight.reason, /More than one of your agents is acting/);

  // Player priority 2: single controlled owned token beats assigned agent when not acting.
  fight.combatant = cNpc;
  const p2 = resolveWeaponShortcutTarget({
    user: { isGM: false, character: a1 },
    combat: fight,
    combats: [fight],
    controlledTokens: [{ actor: a2, id: "t2" }],
    actors: [a1, a2]
  });
  assert.equal(p2.actor, a2);

  // Player priority 2 ambiguity: multiple controlled owned tokens.
  const ambigTokens = resolveWeaponShortcutTarget({
    user: { isGM: false, character: a1 },
    combat: null,
    combats: [],
    controlledTokens: [{ actor: a1 }, { actor: a2 }],
    actors: [a1, a2]
  });
  assert.equal(ambigTokens.actor, null);
  assert.match(ambigTokens.reason, /More than one owned token is selected/);

  // Player priority 3: assigned agent.
  const p3 = resolveWeaponShortcutTarget({
    user: { isGM: false, character: a2 },
    combat: null,
    combats: [],
    controlledTokens: [],
    actors: [a1, a2]
  });
  assert.equal(p3.actor, a2);

  // Player priority 3 ambiguity: unassigned with 2 owned agents.
  const ambigAgents = resolveWeaponShortcutTarget({
    user: { isGM: false, character: null },
    combat: null,
    combats: [],
    controlledTokens: [],
    actors: [a1, a2]
  });
  assert.equal(ambigAgents.actor, null);
  assert.match(ambigAgents.reason, /own more than one agent/i);

  // Unassigned with 0 owned agents.
  const none = resolveWeaponShortcutTarget({
    user: { isGM: false, character: null },
    combat: null,
    combats: [],
    controlledTokens: [],
    actors: []
  });
  assert.equal(none.actor, null);
  assert.match(none.reason, /No character is assigned/);
});

test("player actingWeapon checks turn state, half actions, readied trigger and weapon errors before rolling", async () => {
  const attacks = [];
  const agent = makeActor("v1", "Vector", {
    rollAttack: async (item, options, commit) => {
      attacks.push({ item: item.name, options, hasCommit: typeof commit === "function" });
      return { id: "msg" };
    }
  });
  const pistol = makeWeapon("w1", "Pistol", agent);
  const knife = makeWeapon("w2", "Knife", agent);
  agent.items.set(pistol.id, pistol);
  agent.items.set(knife.id, knife);

  const npc = makeActor("n1", "Guard", { type: "npc", isOwner: false });
  const combat = { id: "cb1", started: true, round: 1, turn: 0, combatants: makeCollection() };
  const cAgent = makeCombatant("ca", agent, combat, { used: 0 });
  const cNpc = makeCombatant("cn", npc, combat, { used: 0 });
  combat.combatants.set(cAgent.id, cAgent);
  combat.combatants.set(cNpc.id, cNpc);
  agent.participatingCombat = combat;

  game.user = { id: "pat", isGM: false, character: agent };
  game.actors = [agent];
  game.combat = combat;
  game.combats = makeCollection([combat]);
  canvas.tokens.controlled = [];

  // Off-turn: refused.
  notices.length = 0;
  combat.combatant = cNpc;
  assert.equal(actingWeapon(0), true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(attacks.length, 0);
  assert.match(notices.at(-1)[1], /Wait for Vector/);

  // Own turn with 0 half actions left: refused.
  notices.length = 0;
  combat.combatant = cAgent;
  cAgent.flags.spycraft2.actions.used = 2;
  assert.equal(actingWeapon(0), true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(attacks.length, 0);
  assert.match(notices.at(-1)[1], /No half actions left/);

  // Triggered readied action overrides 0 half actions and allows 1 half action (sortedWeapons puts Knife before Pistol).
  cAgent.flags.spycraft2.readiedTriggered = { round: 1, turn: 0, used: false, lapsed: false };
  assert.equal(actingWeapon(1), true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(attacks.length, 1);
  assert.equal(attacks[0].item, "Pistol");
  assert.equal(attacks[0].options.turnHalfActionsLeft, 1);
  assert.equal(attacks[0].hasCommit, true);

  // Linked tokens: when Token A is controlled and Token B is acting, Alt+1 switches control to Token B for
  // measurement/roll and restores Token A afterwards.
  let controlledDuringRoll = null;
  const tokA = {
    id: "tokA",
    actor: agent,
    control({ releaseOthers } = {}) {
      canvas.tokens.controlled = releaseOthers ? [tokA] : [...canvas.tokens.controlled, tokA];
    }
  };
  const tokB = {
    id: "tokB",
    actor: agent,
    control({ releaseOthers } = {}) {
      canvas.tokens.controlled = releaseOthers ? [tokB] : [...canvas.tokens.controlled, tokB];
    }
  };
  canvas.tokens = {
    controlled: [tokA],
    releaseAll() {
      canvas.tokens.controlled = [];
    },
    get(id) {
      return id === "tokA" ? tokA : id === "tokB" ? tokB : null;
    }
  };
  cAgent.token = { id: "tokB", actor: agent, object: tokB };
  cAgent.flags.spycraft2.readiedTriggered = null;
  cAgent.flags.spycraft2.actions.used = 0;
  const origRollAttack = agent.rollAttack;
  agent.rollAttack = async (...args) => {
    controlledDuringRoll = canvas.tokens.controlled.map(t => t.id);
    return origRollAttack(...args);
  };
  assert.equal(actingWeapon(0), true);
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(controlledDuringRoll, ["tokB"], "measurement origin uses acting Token B");
  assert.deepEqual(
    canvas.tokens.controlled.map(t => t.id),
    ["tokA"],
    "previous controlled Token A is restored after the attack"
  );
  agent.rollAttack = origRollAttack;
  canvas.tokens = { controlled: [] };

  // Missing weapon slot (index 2): refused cleanly.
  notices.length = 0;
  assert.equal(actingWeapon(2), true);
  assert.match(notices.at(-1)[1], /has no weapon 3/);

  // Outside combat: rolls without attaching a combat commit callback.
  attacks.length = 0;
  agent.participatingCombat = null;
  game.combat = null;
  game.combats = makeCollection();
  assert.equal(actingWeapon(0), true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(attacks.length, 1);
  assert.equal(attacks[0].item, "Knife");
  assert.equal(attacks[0].hasCommit, false);
});

test("enableHotbarDrag and onHotbarDrop support weapons, skills, saves, attributes, Knowledge, damage and combat actions for agent and NPC", async () => {
  const actor = makeActor("v1", "Vector", { type: "agent" });
  const pistol = makeWeapon("w1", "Pistol", actor);
  actor.items.set(pistol.id, pistol);

  const weaponRow = makeElement({ itemId: pistol.id });
  const attackBtn = makeElement({ action: "rollAttack", itemId: pistol.id });
  const damageBtn = makeElement({ action: "rollDamage" }, { parent: weaponRow });
  const braceBtn = makeElement({ action: "takeBrace" }, { parent: weaponRow });
  const aimBtn = makeElement({ action: "takeAim" }, { parent: weaponRow });
  const reloadBtn = makeElement({ action: "reloadWeapon" }, { parent: weaponRow });
  const skillBtn = makeElement({ action: "rollSkill", skill: "athletics", ability: "str" }, { text: "Athletics +4" });
  const saveBtn = makeElement({ action: "rollSave", save: "ref" }, { text: "Reflex +5" });
  const abilityBtn = makeElement({ action: "rollAbility", ability: "dex" }, { text: "Dexterity +3" });
  const knowledgeBtn = makeElement({ action: "rollKnowledge" }, { text: "Knowledge +2" });
  const totalDefBtn = makeElement({ action: "takeTotalDefense" }, { text: "Total Defense" });
  const standUpBtn = makeElement({ action: "setMovementCondition", condition: "standUp" }, { text: "Stand up" });
  const dropProneBtn = makeElement({ action: "setMovementCondition", condition: "prone" }, { text: "Drop prone" });
  const readyBtn = makeElement({ action: "readyAction" }, { text: "Ready" });
  const delayBtn = makeElement({ action: "delayAction" }, { text: "Delay" });
  const endTurnBtn = makeElement({ action: "endTurn" }, { text: "End turn" });
  const boostDefBtn = makeElement({ action: "boostDefense" }, { text: "Boost Defense" });
  const initBtn = makeElement({ action: "rollInitiative" }, { text: "Initiative" });

  const bySelector = {
    ".sc2-weapon[data-item-id]": [weaponRow],
    '[data-action="rollAttack"][data-item-id]': [attackBtn],
    '[data-action="rollDamage"]': [damageBtn],
    '[data-action="rollSkill"][data-skill], [data-action="rollNpcSkill"][data-skill]': [skillBtn],
    '[data-action="rollSave"][data-save]': [saveBtn],
    '[data-action="rollAbility"][data-ability]': [abilityBtn],
    '[data-action="rollKnowledge"]': [knowledgeBtn],
    '[data-action="takeBrace"]': [braceBtn],
    '[data-action="takeAim"]': [aimBtn],
    '[data-action="reloadWeapon"]': [reloadBtn],
    '[data-action="takeTotalDefense"]': [totalDefBtn],
    '.tool-actions [data-action="setMovementCondition"][data-condition="standUp"]': [standUpBtn],
    '.tool-actions [data-action="setMovementCondition"][data-condition="prone"]': [dropProneBtn],
    '[data-action="readyAction"]': [readyBtn],
    '[data-action="delayAction"]': [delayBtn],
    '[data-action="endTurn"]': [endTurnBtn],
    '[data-action="boostDefense"]': [boostDefBtn],
    '[data-action="rollInitiative"]': [initBtn]
  };
  const root = { querySelectorAll: sel => bySelector[sel] ?? [] };
  enableHotbarDrag(root, actor);

  const dmgDrag = damageBtn.triggerDrag();
  assert.equal(dmgDrag.stopped, true, "damage drag stops propagation to weapon row");
  assert.equal(dmgDrag.payload.type, "spycraft2.damage");
  assert.equal(dmgDrag.payload.itemUuid, pistol.uuid);

  const braceDrag = braceBtn.triggerDrag();
  assert.equal(braceDrag.stopped, true);
  assert.equal(braceDrag.payload.action, "takeBrace");
  assert.equal(braceDrag.payload.itemUuid, pistol.uuid);
  const aimDrag = aimBtn.triggerDrag();
  assert.equal(aimDrag.stopped, true);
  assert.equal(aimDrag.payload.action, "takeAim");
  assert.equal(aimDrag.payload.itemUuid, pistol.uuid);

  const reloadDrag = reloadBtn.triggerDrag();
  assert.equal(reloadDrag.stopped, true);
  assert.equal(reloadDrag.payload.action, "reloadWeapon");
  assert.equal(reloadDrag.payload.itemUuid, pistol.uuid);

  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : uuid === pistol.uuid ? pistol : null);
  made.length = 0;
  assigned.length = 0;
  game.macros = [];
  game.user = { id: "pat", isGM: false, assignHotbarMacro: async (m, slot) => assigned.push([m.name, slot]) };

  const payloads = [
    weaponRow.triggerDrag().payload,
    attackBtn.triggerDrag().payload,
    dmgDrag.payload,
    skillBtn.triggerDrag().payload,
    saveBtn.triggerDrag().payload,
    abilityBtn.triggerDrag().payload,
    knowledgeBtn.triggerDrag().payload,
    aimDrag.payload,
    reloadDrag.payload,
    totalDefBtn.triggerDrag().payload,
    standUpBtn.triggerDrag().payload,
    dropProneBtn.triggerDrag().payload,
    readyBtn.triggerDrag().payload,
    delayBtn.triggerDrag().payload,
    endTurnBtn.triggerDrag().payload,
    boostDefBtn.triggerDrag().payload,
    initBtn.triggerDrag().payload
  ];
  payloads.forEach((p, idx) => {
    assert.equal(onHotbarDrop(null, p, idx + 1), false, `handled agent drop ${p.type}/${p.action ?? ""}`);
  });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(made.length, payloads.length);
  assert.equal(made[2].name, "Vector: Pistol (Damage)");
  assert.equal(made[4].name, "Vector: Reflex");
  assert.equal(made[5].name, "Vector: Dexterity");
  assert.equal(made[6].name, "Vector: Knowledge");
  assert.equal(made[9].name, "Vector: Total Defense");

  // NPC sheet drag & drop: weapons, damage, NPC skill, save, attribute, reload, and NPC damage save.
  const npc = makeActor("n-drag", "Guard", { type: "npc" });
  const carbine = makeWeapon("w-npc", "Carbine", npc);
  npc.items.set(carbine.id, carbine);

  const npcWeaponRow = makeElement({ itemId: carbine.id });
  const npcDamageBtn = makeElement({ action: "rollDamage" }, { parent: npcWeaponRow });
  const npcReloadBtn = makeElement({ action: "reloadWeapon" }, { parent: npcWeaponRow });
  const npcSkillBtn = makeElement({ action: "rollNpcSkill", skill: "notice" }, { text: "Notice +6" });
  const npcSaveBtn = makeElement({ action: "rollSave", save: "fort" }, { text: "Fortitude +4" });
  const npcAbilityBtn = makeElement({ action: "rollAbility", ability: "str" }, { text: "Strength +2" });
  const npcDmgSaveBtn = makeElement({ action: "npcDamageSave" }, { text: "Damage Save" });

  const npcSelectors = {
    ".sc2-weapon[data-item-id]": [npcWeaponRow],
    '[data-action="rollDamage"]': [npcDamageBtn],
    '[data-action="reloadWeapon"]': [npcReloadBtn],
    '[data-action="rollSkill"][data-skill], [data-action="rollNpcSkill"][data-skill]': [npcSkillBtn],
    '[data-action="rollSave"][data-save]': [npcSaveBtn],
    '[data-action="rollAbility"][data-ability]': [npcAbilityBtn],
    '[data-action="npcDamageSave"]': [npcDmgSaveBtn]
  };
  enableHotbarDrag({ querySelectorAll: sel => npcSelectors[sel] ?? [] }, npc);

  globalThis.fromUuidSync = uuid => (uuid === npc.uuid ? npc : uuid === carbine.uuid ? carbine : null);
  made.length = 0;
  const npcPayloads = [
    npcWeaponRow.triggerDrag().payload,
    npcDamageBtn.triggerDrag().payload,
    npcReloadBtn.triggerDrag().payload,
    npcSkillBtn.triggerDrag().payload,
    npcSaveBtn.triggerDrag().payload,
    npcAbilityBtn.triggerDrag().payload,
    npcDmgSaveBtn.triggerDrag().payload
  ];
  npcPayloads.forEach((p, idx) => {
    assert.equal(onHotbarDrop(null, p, idx + 1), false, `handled NPC drop ${p.type}/${p.action ?? ""}`);
  });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(made.length, npcPayloads.length);
  assert.equal(made[0].name, "Guard: Carbine");
  assert.equal(made[1].name, "Guard: Carbine (Damage)");
  assert.equal(made[2].name, "Guard: Reload (Carbine)");
  assert.equal(made[3].name, "Guard: Notice");
  assert.equal(made[4].name, "Guard: Fortitude");
  assert.equal(made[5].name, "Guard: Strength");
  assert.equal(made[6].name, "Guard: Damage save");

  // Unknown or invalid drops are rejected cleanly (left to Foundry).
  assert.equal(onHotbarDrop(null, { type: "spycraft2.save", actorUuid: actor.uuid, save: "bogus" }, 1), true);
  assert.equal(onHotbarDrop(null, { type: "spycraft2.ability", actorUuid: actor.uuid, ability: "bogus" }, 1), true);
  assert.equal(
    onHotbarDrop(null, { type: "spycraft2.combatAction", actorUuid: actor.uuid, action: "evalEvil" }, 1),
    true
  );
});

test("rollFromMacro executes saves, attributes, Knowledge, damage and enforces ownership, stale source and turn state", async () => {
  const calls = [];
  let attackResult = { id: "atk1" };
  const actor = makeActor("v1", "Vector", {
    rollSave: async (...args) => calls.push(["save", ...args]),
    rollAbility: async (...args) => calls.push(["ability", ...args]),
    rollKnowledge: async (...args) => calls.push(["knowledge", ...args]),
    rollDamage: async (item, opts) => calls.push(["damage", item.name, opts]),
    rollAttack: async (item, opts, commit) => {
      calls.push(["attack", item.name, opts, typeof commit === "function"]);
      return attackResult;
    }
  });
  const pistol = makeWeapon("w1", "Pistol", actor);
  actor.items.set(pistol.id, pistol);
  const theirs = makeActor("t1", "Rival", { isOwner: false });

  globalThis.fromUuid = async uuid => {
    if (uuid === actor.uuid) return actor;
    if (uuid === pistol.uuid) return pistol;
    if (uuid === theirs.uuid) return theirs;
    return null;
  };
  game.user = { id: "pat", isGM: false };
  game.combat = null;
  game.combats = new Map();

  // Normal and Shift rolls for save, ability, Knowledge, damage.
  await rollFromMacro({ kind: "save", actorUuid: actor.uuid, save: "ref" }, { shiftKey: true });
  await rollFromMacro({ kind: "ability", actorUuid: actor.uuid, ability: "dex" }, {});
  await rollFromMacro({ kind: "knowledge", actorUuid: actor.uuid }, { shiftKey: true });
  await rollFromMacro({ kind: "damage", itemUuid: pistol.uuid }, { shiftKey: true });
  assert.deepEqual(calls, [
    ["save", "ref", { askContext: false, askModifier: false }],
    ["ability", "dex", { askContext: true }],
    ["knowledge", { quick: true }],
    ["damage", "Pistol", { quick: true }]
  ]);

  // Missing / stale / non-owner refusals.
  notices.length = 0;
  calls.length = 0;
  await rollFromMacro({ kind: "save", actorUuid: "Actor.missing", save: "ref" }, {});
  await rollFromMacro({ kind: "save", actorUuid: theirs.uuid, save: "ref" }, {});
  await rollFromMacro({ kind: "save", actorUuid: actor.uuid, save: "bogus" }, {});
  await rollFromMacro({ kind: "ability", actorUuid: actor.uuid, ability: "bogus" }, {});
  await rollFromMacro({ kind: "damage", itemUuid: "Actor.v1.Item.gone" }, {});
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "bogus" }, {});
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "takeTotalDefense" }, {});
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "npcDamageSave" }, {});
  assert.equal(calls.length, 0);
  assert.deepEqual(
    notices.map(([, text]) => text),
    [
      "That character or item is no longer available on this scene.",
      "You do not own that character.",
      "That save is no longer available.",
      "That attribute is no longer available.",
      "That character or item is no longer available on this scene.",
      "That combat action is no longer available.",
      "Enter combat first.",
      "Only the GC can use that action."
    ]
  );

  // Turn-state re-checks in combat for weapon and combat action macros.
  const npc = makeActor("n1", "Guard", { type: "npc", isOwner: false });
  const combat = { id: "cb2", started: true, round: 1, turn: 0, combatants: makeCollection() };
  const cActor = makeCombatant("ca", actor, combat, { used: 1 });
  const cNpc = makeCombatant("cn", npc, combat, { used: 0 });
  combat.combatants.set(cActor.id, cActor);
  combat.combatants.set(cNpc.id, cNpc);
  combat.combatant = cNpc;
  actor.participatingCombat = combat;
  game.combat = combat;
  game.combats = makeCollection([combat]);

  // Off-turn: player weapon macro goes through without charging (reactions/free attacks); combat-action macro refuses.
  notices.length = 0;
  calls.length = 0;
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "attack");
  assert.equal(calls[0][1], "Pistol");
  assert.equal(calls[0][3], false, "off-turn weapon macro is not charged");
  assert.equal(notices.length, 0);

  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "endTurn" }, {});
  assert.deepEqual(
    notices.map(([, text]) => text),
    ["Wait for Vector’s turn."]
  );

  // Own turn with 0 half actions left: existing weapon macros keep working; warn only when the attack goes through.
  notices.length = 0;
  calls.length = 0;
  combat.combatant = cActor;
  cActor.flags.spycraft2.actions.used = 2;
  cActor.update = async patch => {
    if (patch["flags.spycraft2.actions"]) cActor.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
    if (Object.hasOwn(patch, "flags.spycraft2.readiedTriggered.used") && cActor.flags.spycraft2.readiedTriggered)
      cActor.flags.spycraft2.readiedTriggered.used = patch["flags.spycraft2.readiedTriggered.used"];
  };
  const origActorRollAttack = actor.rollAttack;
  let declaredCost = "half";
  actor.rollAttack = async (item, opts, commit) => {
    calls.push(["attack", item.name, opts, typeof commit === "function"]);
    const post = async () => attackResult;
    return typeof commit === "function" ? commit(declaredCost, post) : post();
  };

  attackResult = null;
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(calls.length, 1);
  assert.equal(notices.length, 0, "cancelled zero-action weapon macro emits no overspend warning");

  attackResult = { id: "atk2" };
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(calls.length, 2);
  assert.equal(notices.length, 1);
  assert.equal(notices[0][0], "warn");
  assert.match(notices[0][1], /had 0 half actions left/i);

  // Test weapon macro at 2, 1, and 0 half actions with half and full costs, triggered Ready and cancelled attack,
  // for both player and GC.
  for (const isGM of [false, true]) {
    game.user = { id: isGM ? "gc" : "pat", isGM };
    // 2 half actions left: half spends 1, full spends 2 via guarded commitHudAttack (no overspend warning).
    for (const [cost, expectedUsed] of [
      ["half", 1],
      ["full", 2]
    ]) {
      notices.length = 0;
      cActor.flags.spycraft2.actions = { round: 1, used: 0 };
      cActor.flags.spycraft2.readiedTriggered = null;
      declaredCost = cost;
      attackResult = { id: `ok-${isGM}-${cost}` };
      await rollFromMacro({ itemUuid: pistol.uuid }, {});
      assert.equal(cActor.flags.spycraft2.actions.used, expectedUsed, `isGM=${isGM} 2 left + ${cost}`);
      assert.equal(notices.filter(([k]) => k === "warn").length, 0, `no overspend warning for 2 left + ${cost}`);
    }
    // 1 half action left + half: spends 1 via guarded commitHudAttack (no warning).
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 1 };
    declaredCost = "half";
    attackResult = { id: `one-half-${isGM}` };
    await rollFromMacro({ itemUuid: pistol.uuid }, {});
    assert.equal(cActor.flags.spycraft2.actions.used, 2, `isGM=${isGM} 1 left + half`);
    assert.equal(notices.filter(([k]) => k === "warn").length, 0);

    // 1 half action left + full: goes ahead, marks remaining half action spent, warns AFTER attack.
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 1 };
    declaredCost = "full";
    attackResult = { id: `one-full-${isGM}` };
    await rollFromMacro({ itemUuid: pistol.uuid }, {});
    assert.equal(
      cActor.flags.spycraft2.actions.used,
      2,
      `isGM=${isGM} 1 left + full marks remaining half action spent`
    );
    assert.equal(notices.filter(([k]) => k === "warn").length, 1, `isGM=${isGM} 1 left + full emits overspend warning`);

    // 1 half action left + full cancelled: nothing spent, no warning.
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 1 };
    declaredCost = "full";
    attackResult = null;
    await rollFromMacro({ itemUuid: pistol.uuid }, {});
    assert.equal(cActor.flags.spycraft2.actions.used, 1, `isGM=${isGM} cancelled full keeps 1 left`);
    assert.equal(notices.filter(([k]) => k === "warn").length, 0);

    // 0 half actions left + full: goes ahead, warns after attack.
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 2 };
    declaredCost = "full";
    attackResult = { id: `zero-full-${isGM}` };
    await rollFromMacro({ itemUuid: pistol.uuid }, {});
    assert.equal(notices.filter(([k]) => k === "warn").length, 1, `isGM=${isGM} 0 left + full warns`);

    // Triggered Ready: half consumes ready via commitHudAttack, full consumes ready via markActionSpent, cancelled leaves unused.
    for (const [cost, result, expectedUsed] of [
      ["half", { id: "r-half" }, true],
      ["full", { id: "r-full" }, true],
      ["full", null, false]
    ]) {
      notices.length = 0;
      cActor.flags.spycraft2.actions = { round: 1, used: 2 };
      cActor.flags.spycraft2.readiedTriggered = { round: 1, turn: 0, used: false, lapsed: false };
      declaredCost = cost;
      attackResult = result;
      await rollFromMacro({ itemUuid: pistol.uuid }, {});
      assert.equal(
        cActor.flags.spycraft2.readiedTriggered.used,
        expectedUsed,
        `isGM=${isGM} ready + ${cost} (${result ? "posted" : "cancelled"})`
      );
      assert.equal(notices.filter(([k]) => k === "warn").length, 0);
    }
  }
  cActor.flags.spycraft2.readiedTriggered = null;
  game.user = { id: "pat", isGM: false };
  actor.rollAttack = origActorRollAttack;
  attackResult = { id: "atk3" };

  // Own turn with 1 half action left: Total Defense and Ready refused (need full action), weapon attack charged.
  notices.length = 0;
  calls.length = 0;
  cActor.flags.spycraft2.actions.used = 1;
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "takeTotalDefense" }, {});
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "readyAction" }, {});
  assert.deepEqual(
    notices.map(([, text]) => text),
    [
      "Total Defense takes a full action, and less is left this turn.",
      "Ready takes a full action, and less is left this turn."
    ]
  );
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "attack");
  assert.equal(calls[0][1], "Pistol");
  assert.equal(calls[0][3], true, "on-turn weapon macro with actions left uses guarded commit");

  // Registered hudActionsFor handler executes allowed combat actions with turn guards.
  const dispatched = [];
  installHotbar({
    hudActionsFor: (hudActor, _token, _refresh, validateTurn) => (name, _event, target) => {
      validateTurn();
      dispatched.push({ actor: hudActor.name, name, itemId: target?.dataset?.itemId ?? null });
      return true;
    }
  });
  cActor.flags.spycraft2.actions.used = 0;
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "takeTotalDefense" }, {});
  await rollFromMacro(
    { kind: "combatAction", actorUuid: actor.uuid, action: "reloadWeapon", itemUuid: pistol.uuid },
    {}
  );
  await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "endTurn" }, {});
  assert.deepEqual(dispatched, [
    { actor: "Vector", name: "takeTotalDefense", itemId: null },
    { actor: "Vector", name: "reloadWeapon", itemId: "w1" },
    { actor: "Vector", name: "endTurn", itemId: null }
  ]);

  // GC is never blocked by player off-turn or half-action refusals on weapon or reload macros.
  const npcAttacks = [];
  const gcNpc = makeActor("gn1", "Guard", {
    type: "npc",
    isOwner: true,
    rollAttack: async (item, opts, commit) =>
      npcAttacks.push({ item: item.name, opts, hasCommit: typeof commit === "function" })
  });
  const rifle = makeWeapon("rw1", "Rifle", gcNpc);
  gcNpc.items.set(rifle.id, rifle);
  const cGcNpc = makeCombatant("cgn", gcNpc, combat, { used: 2 });
  combat.combatants.set(cGcNpc.id, cGcNpc);
  gcNpc.participatingCombat = combat;
  combat.combatant = cActor; // Not the NPC's turn!
  game.user = { id: "gc", isGM: true };
  const prevFromUuid = globalThis.fromUuid;
  globalThis.fromUuid = async uuid => (uuid === gcNpc.uuid ? gcNpc : uuid === rifle.uuid ? rifle : prevFromUuid(uuid));
  notices.length = 0;
  dispatched.length = 0;
  await rollFromMacro({ itemUuid: rifle.uuid }, {});
  await rollFromMacro(
    { kind: "combatAction", actorUuid: gcNpc.uuid, action: "reloadWeapon", itemUuid: rifle.uuid },
    {}
  );
  assert.equal(notices.length, 0);
  assert.equal(npcAttacks.length, 1);
  assert.equal(npcAttacks[0].item, "Rifle");
  assert.equal(npcAttacks[0].hasCommit, false);
  assert.deepEqual(dispatched, [{ actor: "Guard", name: "reloadWeapon", itemId: "rw1" }]);
});

test("reload macro works through real hudActionsFor for both agent and NPC", async () => {
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const prevGame = globalThis.game,
    prevUi = globalThis.ui,
    prevFoundry = globalThis.foundry,
    prevChat = globalThis.ChatMessage;
  installFoundry({
    user: { id: "gc", isGM: true },
    settings: { usagePeriodReview: null, campaignRules: {} }
  });
  globalThis.foundry.applications.api.HandlebarsApplicationMixin = Base => Base;
  globalThis.foundry.applications.api.ApplicationV2 = class {};
  globalThis.foundry.applications.sheets = { ActorSheetV2: class {}, ItemSheetV2: class {} };
  globalThis.ChatMessage = {
    create: async data => ({ id: "aimcard1", ...data, update: async () => ({}) }),
    getSpeaker: ({ actor }) => ({ alias: actor?.name })
  };
  globalThis.ui = prevUi;
  const { hudActionsFor } = await import("../module/sheets/actor-sheet.mjs");
  installHotbar({ hudActionsFor });

  const updates = [];
  const makeReloadableWeapon = (id, name, parent) => {
    const w = makeWeapon(id, name, parent, {
      isOwner: true,
      system: {
        carried: true,
        equipped: true,
        category: "handgun",
        ammo: "12M3",
        shotsLoaded: 4,
        shotsSpare: 24
      },
      update: async patch => {
        updates.push({ id, actor: parent.name, patch });
        if (Object.hasOwn(patch, "system.shotsLoaded")) w.system.shotsLoaded = patch["system.shotsLoaded"];
        if (Object.hasOwn(patch, "system.shotsSpare")) w.system.shotsSpare = patch["system.shotsSpare"];
        return w;
      }
    });
    return w;
  };

  const agent = makeActor("ag-r", "Vector", { type: "agent", isOwner: true });
  const aGun = makeReloadableWeapon("aw1", "9mm", agent);
  agent.items.set(aGun.id, aGun);

  const npc = makeActor("np-r", "Guard", { type: "npc", isOwner: true });
  const nGun = makeReloadableWeapon("nw1", "Carbine", npc);
  npc.items.set(nGun.id, nGun);

  globalThis.game.combat = null;
  globalThis.game.combats = makeCollection();
  globalThis.fromUuid = async uuid => {
    if (uuid === agent.uuid) return agent;
    if (uuid === aGun.uuid) return aGun;
    if (uuid === npc.uuid) return npc;
    if (uuid === nGun.uuid) return nGun;
    return null;
  };

  try {
    await rollFromMacro(
      { kind: "combatAction", actorUuid: agent.uuid, action: "reloadWeapon", itemUuid: aGun.uuid },
      {}
    );
    await rollFromMacro({ kind: "combatAction", actorUuid: npc.uuid, action: "reloadWeapon", itemUuid: nGun.uuid }, {});
    assert.equal(aGun.system.shotsLoaded, 12, "agent weapon reloaded through real hudActionsFor");
    assert.equal(nGun.system.shotsLoaded, 12, "NPC weapon reloaded through real hudActionsFor");
    assert.equal(updates.length, 2);
  } finally {
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
    globalThis.foundry = prevFoundry;
    globalThis.ChatMessage = prevChat;
  }
});

test("NPC skill macro dispatches to rollNpcSkill even when NPC has inherited rollSkill", async () => {
  let agentRollSkillCalled = false;
  const npcRollChecks = [];
  const npc = makeActor("np-sk", "Guard", {
    type: "npc",
    isOwner: true,
    system: {
      conditionContext: {},
      abilities: { wis: { mod: 1 } },
      npcProfile: { enabled: true, skills: [{ key: "notice", grade: "III" }] },
      npcBuild: {
        skills: [{ key: "notice", resolved: { bonus: 6, threat: 20, error: 1, ability: "wis", breakdown: [] } }]
      }
    },
    rollSkill: async () => {
      agentRollSkillCalled = true;
    },
    rollCheck: async (formula, data, meta) => {
      npcRollChecks.push({ formula, data, meta });
      return { id: "npc-skill-msg" };
    }
  });
  globalThis.fromUuid = async uuid => (uuid === npc.uuid ? npc : null);
  game.user = { id: "gc", isGM: true };
  notices.length = 0;

  const res = await rollFromMacro({ actorUuid: npc.uuid, skill: "notice" }, {});
  assert.equal(agentRollSkillCalled, false, "NPC macro must not call inherited agent rollSkill");
  assert.ok(res, "rollNpcSkill executed and returned a roll message");
  assert.equal(npcRollChecks.length, 1);
  assert.match(npcRollChecks[0].meta.flavor, /Notice/);
});

test("damage macro links pending hit (including converted subdual) and respects cancelled threat confirmation", async () => {
  const damageCalls = [];
  const target = makeActor("tgt1", "Henchman", { type: "npc", isOwner: false });
  const combat = {
    id: "cb-dmg",
    uuid: "Combat.cb-dmg",
    started: true,
    round: 1,
    turn: 0,
    combatants: makeCollection()
  };
  const agent = makeActor("ag-dmg", "Vector", {
    type: "agent",
    isOwner: true,
    participatingCombat: combat,
    rollDamage: async (item, opts) => {
      damageCalls.push({ item: item.name, opts });
      return { id: "dmg-msg" };
    }
  });
  const baton = makeWeapon("bat1", "Baton", agent);
  agent.items.set(baton.id, baton);
  const cAgent = makeCombatant("ca-dmg", agent, combat, { used: 1 });
  combat.combatants.set(cAgent.id, cAgent);
  combat.combatant = cAgent;

  const pendingHitMsg = {
    id: "atk-msg-1",
    uuid: "ChatMessage.atk-msg-1",
    flags: {
      spycraft2: {
        checkKind: "attack",
        actorUuid: agent.uuid,
        weaponUuid: baton.uuid,
        countContext: { combatUuid: combat.uuid },
        successConfirmed: true,
        attackContext: { ranged: false, convertedSubdual: true },
        attackResolution: { hit: true, hits: 1, targetUuid: target.uuid, targetName: "Henchman" }
      }
    }
  };
  game.combat = combat;
  game.combats = makeCollection([combat]);
  game.messages = [pendingHitMsg];
  game.user = { id: "pat", isGM: false };
  globalThis.fromUuid = async uuid => (uuid === baton.uuid ? baton : uuid === agent.uuid ? agent : null);
  globalThis.fromUuidSync = uuid =>
    uuid === target.uuid ? target : uuid === pendingHitMsg.uuid ? pendingHitMsg : null;

  // Pending hit links sourceAttack and targetActorUuid so rollDamage applies the hit's converted subdual context.
  notices.length = 0;
  await rollFromMacro({ kind: "damage", itemUuid: baton.uuid }, { shiftKey: true });
  assert.equal(damageCalls.length, 1);
  assert.equal(damageCalls[0].opts.sourceAttack?.uuid, pendingHitMsg.uuid);
  assert.equal(damageCalls[0].opts.targetActorUuid, target.uuid);
  assert.equal(damageCalls[0].opts.quick, true);
  assert.match(notices.at(-1)[1], /Damage for the hit on Henchman/);

  // Open threat confirmation cancelled: returns null and does not call rollDamage.
  pendingHitMsg.flags.spycraft2.threatConfirmed = true;
  const origConfirm = globalThis.foundry?.applications?.api?.DialogV2?.confirm;
  globalThis.foundry.applications.api.DialogV2.confirm = async () => false;
  try {
    damageCalls.length = 0;
    const cancelled = await rollFromMacro({ kind: "damage", itemUuid: baton.uuid }, {});
    assert.equal(cancelled, null);
    assert.equal(damageCalls.length, 0, "cancelled open-threat confirmation skips damage roll");
  } finally {
    globalThis.foundry.applications.api.DialogV2.confirm = origConfirm;
  }

  // NPC damage macro keeps direct actor.rollDamage behavior.
  const npcDamageCalls = [];
  const npc = makeActor("npc-dmg", "Guard", {
    type: "npc",
    isOwner: true,
    rollDamage: async (item, opts) => npcDamageCalls.push({ item: item.name, opts })
  });
  const club = makeWeapon("cl1", "Club", npc);
  npc.items.set(club.id, club);
  globalThis.fromUuid = async uuid => (uuid === club.uuid ? club : null);
  await rollFromMacro({ kind: "damage", itemUuid: club.uuid }, { shiftKey: true });
  assert.deepEqual(npcDamageCalls, [{ item: "Club", opts: { quick: true } }]);
});

test("over-budget weapon macro refuses stale turn before posting and never charges a new turn after posting", async () => {
  let postCount = 0;
  const combat = { id: "cb-stale", started: true, round: 1, turn: 0, combatants: makeCollection() };
  const actor = makeActor("ag-stale", "Vector", {
    type: "agent",
    isOwner: true,
    participatingCombat: combat
  });
  const pistol = makeWeapon("wp-stale", "Pistol", actor);
  actor.items.set(pistol.id, pistol);
  const cActor = makeCombatant("ca-stale", actor, combat, { used: 2 });
  cActor.update = async patch => {
    if (patch["flags.spycraft2.actions"]) cActor.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
  };
  combat.combatants.set(cActor.id, cActor);
  combat.combatant = cActor;

  game.combat = combat;
  game.combats = makeCollection([combat]);
  game.user = { id: "pat", isGM: false };
  globalThis.fromUuid = async uuid => (uuid === pistol.uuid ? pistol : uuid === actor.uuid ? actor : null);

  // Case 1: macro opened at 0 actions in round 1; round advances to round 2 before commit confirms -> refused, no post, no charge.
  actor.rollAttack = async (_item, _opts, commit) => {
    combat.round = 2;
    cActor.flags.spycraft2.actions = { round: 2, used: 0 };
    return commit("half", async () => {
      postCount++;
      return { id: "should-not-post" };
    });
  };
  notices.length = 0;
  postCount = 0;
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(postCount, 0, "stale-turn attack is refused before posting");
  assert.equal(cActor.flags.spycraft2.actions.used, 0, "round 2 turn is not charged");
  assert.equal(notices.length, 1);
  assert.equal(notices[0][0], "warn");

  // Case 2: turn moves to round 2 while post() is in flight -> post finishes, round 2 is NOT charged, user is told.
  combat.round = 1;
  cActor.flags.spycraft2.actions = { round: 1, used: 2 };
  actor.rollAttack = async (_item, _opts, commit) =>
    commit("half", async () => {
      postCount++;
      combat.round = 2;
      cActor.flags.spycraft2.actions = { round: 2, used: 0 };
      return { id: "in-flight-post" };
    });
  notices.length = 0;
  postCount = 0;
  const posted = await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(postCount, 1);
  assert.deepEqual(posted, { id: "in-flight-post" });
  assert.equal(cActor.flags.spycraft2.actions.used, 0, "new round 2 turn is not charged");
  assert.equal(notices.length, 1);
  assert.equal(notices[0][0], "warn");
  assert.match(notices[0][1], /new turn was not charged/i);
});

test("Brace and Aim macros use real hudActionsFor, with GC override, player refusal and itemless Aim drag", async () => {
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const prevGame = globalThis.game,
    prevUi = globalThis.ui,
    prevFoundry = globalThis.foundry,
    prevChat = globalThis.ChatMessage,
    prevCanvas = globalThis.canvas;
  let dialogAnswer = { targetUuid: "Actor.aim-tgt" };
  installFoundry({
    user: { id: "gc", isGM: true },
    settings: { usagePeriodReview: null, campaignRules: {} },
    dialog: async () => dialogAnswer
  });
  globalThis.foundry.applications.api.HandlebarsApplicationMixin = Base => Base;
  globalThis.foundry.applications.api.ApplicationV2 = class {};
  globalThis.foundry.applications.sheets = { ActorSheetV2: class {}, ItemSheetV2: class {} };
  globalThis.ChatMessage = {
    create: async data => ({ id: "aimcard1", ...data, update: async () => ({}) }),
    getSpeaker: ({ actor }) => ({ alias: actor?.name })
  };
  globalThis.ui = prevUi;
  const { hudActionsFor } = await import("../module/sheets/actor-sheet.mjs");
  installHotbar({ hudActionsFor });

  const combat = {
    id: "cb-aim",
    uuid: "Combat.cb-aim",
    started: true,
    round: 1,
    turn: 0,
    combatants: makeCollection()
  };
  let braceFlag = null;
  let aimFlag = null;
  const actor = makeActor("ag-aim", "Vector", {
    type: "agent",
    isOwner: true,
    participatingCombat: combat,
    getFlag: (_scope, key) => (key === "aim" ? aimFlag : key === "brace" ? braceFlag : null),
    setFlag: async (_scope, key, value) => {
      if (key === "aim") aimFlag = value;
      if (key === "brace") braceFlag = value;
      return value;
    },
    update: async () => actor,
    getActiveTokens: () => [],
    weaponAttack: item => ({ trained: item?.id !== "w-untrained", ranged: true })
  });
  const trainedRifle = makeWeapon("w-trained", "Rifle", actor, {
    system: { carried: true, equipped: true, range: 50, proficiency: "rifle" }
  });
  const untrainedRifle = makeWeapon("w-untrained", "Heavy Rifle", actor, {
    system: { carried: true, equipped: true, range: 50, proficiency: "rifle" }
  });
  actor.items.set(trainedRifle.id, trainedRifle);
  actor.items.set(untrainedRifle.id, untrainedRifle);

  const target = makeActor("aim-tgt", "Henchman", {
    type: "npc",
    isOwner: false,
    getActiveTokens: () => []
  });
  const target2 = makeActor("aim-tgt-2", "Henchman 2", {
    type: "npc",
    isOwner: false,
    getActiveTokens: () => []
  });
  const cActor = makeCombatant("ca-aim", actor, combat, { used: 0 });
  cActor.uuid = "Combat.cb-aim.Combatant.ca-aim";
  cActor.initiative = 15;
  cActor.update = async patch => {
    if (patch["flags.spycraft2.actions"]) cActor.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
  };
  const cTarget = makeCombatant("ct-aim", target, combat, { used: 0 });
  cTarget.initiative = 10;
  const cTarget2 = makeCombatant("ct-aim-2", target2, combat, { used: 0 });
  cTarget2.initiative = 8;
  combat.combatants.set(cActor.id, cActor);
  combat.combatants.set(cTarget.id, cTarget);
  combat.combatants.set(cTarget2.id, cTarget2);
  combat.combatant = cActor;

  globalThis.game.combat = combat;
  globalThis.game.combats = makeCollection([combat]);
  globalThis.game.actors = makeCollection([actor, target, target2]);
  globalThis.canvas = { tokens: { controlled: [], placeables: [] }, scene: null };
  globalThis.fromUuid = async uuid => {
    if (uuid === actor.uuid) return actor;
    if (uuid === trainedRifle.uuid) return trainedRifle;
    if (uuid === untrainedRifle.uuid) return untrainedRifle;
    return null;
  };
  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : uuid === target.uuid ? target : null);

  try {
    await rollFromMacro(
      { kind: "combatAction", actorUuid: actor.uuid, action: "takeBrace", itemUuid: trainedRifle.uuid },
      {}
    );
    assert.equal(braceFlag?.weaponUuid, trainedRifle.uuid);
    assert.equal(cActor.flags.spycraft2.actions.used, 1);
    // Verify itemless Aim button (outside a weapon row) drags without itemUuid and runs like the sheet's button.
    const itemlessAimBtn = makeElement({ action: "takeAim" }, { text: "Aim" });
    enableHotbarDrag({ querySelectorAll: sel => (sel === '[data-action="takeAim"]' ? [itemlessAimBtn] : []) }, actor);
    const drag = itemlessAimBtn.triggerDrag();
    assert.equal(drag.payload.action, "takeAim");
    assert.equal(drag.payload.itemUuid, undefined);

    // 1. GC with enough time left (2 left, half cost, itemless Aim): commitHudStance spends 1, no double-charge, no warn.
    aimFlag = null;
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 0 };
    dialogAnswer = { targetUuid: target.uuid };
    await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "takeAim" }, {});
    assert.ok(aimFlag, "itemless Aim macro sets Aim flag");
    assert.equal(
      cActor.flags.spycraft2.actions.used,
      1,
      "enough time left spends exactly 1 half action via commitHudStance"
    );
    assert.equal(notices.filter(([k]) => k === "warn").length, 0);

    // 2. GC with half cost at 0 left: sets Aim flag, warns, does not refuse.
    aimFlag = null;
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 2 };
    await rollFromMacro(
      { kind: "combatAction", actorUuid: actor.uuid, action: "takeAim", itemUuid: trainedRifle.uuid },
      {}
    );
    assert.ok(aimFlag, "GC Aim at 0 left sets Aim flag");
    assert.equal(cActor.flags.spycraft2.actions.used, 2);
    const warns0 = notices.filter(([k]) => k === "warn");
    assert.equal(warns0.length, 1, `GC Aim at 0 left emits overspend warning: ${JSON.stringify(warns0)}`);

    // 3. GC with full cost (untrained rifle) at 1 left: sets Aim flag, warns, marks remaining 1 half action spent.
    aimFlag = null;
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 1 };
    await rollFromMacro(
      { kind: "combatAction", actorUuid: actor.uuid, action: "takeAim", itemUuid: untrainedRifle.uuid },
      {}
    );
    assert.ok(aimFlag, "GC full-action Aim at 1 left sets Aim flag");
    assert.equal(cActor.flags.spycraft2.actions.used, 2, "GC full-action Aim marks remaining half action spent");
    assert.equal(notices.filter(([k]) => k === "warn").length, 1, "GC full-action Aim emits overspend warning");

    // 4. GC cancels target dialog: no Aim flag, no spend, no warning.
    aimFlag = null;
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 0 };
    dialogAnswer = null;
    const cancelled = await rollFromMacro(
      { kind: "combatAction", actorUuid: actor.uuid, action: "takeAim", itemUuid: trainedRifle.uuid },
      {}
    );
    assert.equal(cancelled, null);
    assert.equal(aimFlag, null);
    assert.equal(cActor.flags.spycraft2.actions.used, 0);
    assert.equal(notices.filter(([k]) => k === "warn").length, 0);

    // 5. Player at 0 left: refused, no Aim flag, no spend.
    globalThis.game.user = { id: "pat", isGM: false };
    aimFlag = null;
    notices.length = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 2 };
    dialogAnswer = { targetUuid: target.uuid };
    await rollFromMacro(
      { kind: "combatAction", actorUuid: actor.uuid, action: "takeAim", itemUuid: trainedRifle.uuid },
      {}
    );
    assert.equal(aimFlag, null, "player Aim at 0 left is refused");
    assert.equal(cActor.flags.spycraft2.actions.used, 2);
  } finally {
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
    globalThis.foundry = prevFoundry;
    globalThis.ChatMessage = prevChat;
    globalThis.canvas = prevCanvas;
  }
});

test("End turn macro through real hudActionsFor and turn guard notifies on first unspent press, ends on second, and is silent when none left", async () => {
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const { clearEndTurnGuard } = await import("../module/apps/turn-guard.mjs");
  const prevGame = globalThis.game,
    prevUi = globalThis.ui,
    prevFoundry = globalThis.foundry,
    prevChat = globalThis.ChatMessage;
  installFoundry({
    user: { id: "pat", isGM: false },
    settings: { usagePeriodReview: null, campaignRules: {} }
  });
  globalThis.foundry.applications.api.HandlebarsApplicationMixin = Base => Base;
  globalThis.foundry.applications.api.ApplicationV2 = class {};
  globalThis.foundry.applications.sheets = { ActorSheetV2: class {}, ItemSheetV2: class {} };
  globalThis.ui = prevUi;
  const { hudActionsFor } = await import("../module/sheets/actor-sheet.mjs");
  installHotbar({ hudActionsFor });

  let nextTurnCalls = 0;
  const combat = {
    id: "cb-end",
    uuid: "Combat.cb-end",
    started: true,
    round: 1,
    turn: 0,
    combatants: makeCollection(),
    nextTurn: async () => {
      nextTurnCalls++;
      return { round: 1, turn: 1 };
    }
  };
  const actor = makeActor("ag-end", "Vector", {
    type: "agent",
    isOwner: true,
    participatingCombat: combat
  });
  const cActor = makeCombatant("ca-end", actor, combat, { used: 0 });
  combat.combatants.set(cActor.id, cActor);
  combat.combatant = cActor;

  globalThis.game.combat = combat;
  globalThis.game.combats = makeCollection([combat]);
  globalThis.game.messages = [];
  globalThis.fromUuid = async uuid => (uuid === actor.uuid ? actor : null);

  try {
    clearEndTurnGuard();
    // 1. With 2 half actions unspent: first press shows visible giveUpNotice and does not end the turn.
    notices.length = 0;
    nextTurnCalls = 0;
    const first = await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "endTurn" }, {});
    assert.equal(first, null);
    assert.equal(nextTurnCalls, 0, "first press with unspent actions does not end turn");
    assert.equal(notices.length, 1, "first press shows exactly one visible notification");
    assert.equal(notices[0][0], "info");
    assert.match(notices[0][1], /2 half actions are unspent/i);

    // 2. Second press within the guard window ends the turn without repeating the giveUpNotice.
    notices.length = 0;
    await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "endTurn" }, {});
    assert.equal(nextTurnCalls, 1, "second press ends the turn");
    assert.equal(notices.length, 0, "second press emits no extra giveUpNotice");

    // 3. With 0 half actions unspent: ends immediately with no notice.
    clearEndTurnGuard();
    notices.length = 0;
    nextTurnCalls = 0;
    cActor.flags.spycraft2.actions = { round: 1, used: 2 };
    await rollFromMacro({ kind: "combatAction", actorUuid: actor.uuid, action: "endTurn" }, {});
    assert.equal(nextTurnCalls, 1, "zero unspent ends immediately");
    assert.equal(notices.length, 0, "no notice when nothing is unspent");
  } finally {
    clearEndTurnGuard();
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
    globalThis.foundry = prevFoundry;
    globalThis.ChatMessage = prevChat;
  }
});
