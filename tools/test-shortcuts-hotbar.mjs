import test from "node:test";
import assert from "node:assert/strict";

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
  SPYCRAFT: {
    skills: {
      notice: { key: "notice", name: "Notice" },
      athletics: { key: "athletics", name: "Athletics" }
    },
    saves: {
      fort: "Fortitude",
      ref: "Reflex",
      will: "Will"
    },
    abilities: {
      str: "Strength",
      dex: "Dexterity"
    }
  },
  statusEffects: []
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
  i18n: { localize: String, lang: "en" },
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

test("enableHotbarDrag and onHotbarDrop support weapons, skills, saves, attributes, Knowledge, damage and combat actions", async () => {
  const actor = makeActor("v1", "Vector");
  const pistol = makeWeapon("w1", "Pistol", actor);
  actor.items.set(pistol.id, pistol);

  const weaponRow = makeElement({ itemId: pistol.id });
  const damageBtn = makeElement({ action: "rollDamage" }, { parent: weaponRow });
  const aimBtn = makeElement({ action: "takeAim" }, { parent: weaponRow });
  const reloadBtn = makeElement({ action: "reloadWeapon" }, { parent: weaponRow });
  const skillBtn = makeElement({ action: "rollSkill", skill: "athletics", ability: "str" }, { text: "Athletics +4" });
  const saveBtn = makeElement({ action: "rollSave", save: "ref" }, { text: "Reflex +5" });
  const abilityBtn = makeElement({ action: "rollAbility", ability: "dex" }, { text: "Dexterity +3" });
  const knowledgeBtn = makeElement({ action: "rollKnowledge" }, { text: "Knowledge +2" });
  const totalDefBtn = makeElement({ action: "takeTotalDefense" }, { text: "Total Defense" });
  const standUpBtn = makeElement({ action: "setMovementCondition", condition: "standUp" }, { text: "Stand up" });
  const dropProneBtn = makeElement({ action: "setMovementCondition", condition: "prone" }, { text: "Drop prone" });
  const endTurnBtn = makeElement({ action: "endTurn" }, { text: "End turn" });

  const bySelector = {
    ".sc2-weapon[data-item-id]": [weaponRow],
    '[data-action="rollAttack"][data-item-id]': [],
    '[data-action="rollDamage"]': [damageBtn],
    '[data-action="rollSkill"][data-skill], [data-action="rollNpcSkill"][data-skill]': [skillBtn],
    '[data-action="rollSave"][data-save]': [saveBtn],
    '[data-action="rollAbility"][data-ability]': [abilityBtn],
    '[data-action="rollKnowledge"]': [knowledgeBtn],
    '[data-action="takeAim"]': [aimBtn],
    '[data-action="reloadWeapon"]': [reloadBtn],
    '[data-action="takeTotalDefense"]': [totalDefBtn],
    '.tool-actions [data-action="setMovementCondition"][data-condition="standUp"]': [standUpBtn],
    '.tool-actions [data-action="setMovementCondition"][data-condition="prone"]': [dropProneBtn],
    '[data-action="endTurn"]': [endTurnBtn]
  };
  const root = { querySelectorAll: sel => bySelector[sel] ?? [] };
  enableHotbarDrag(root, actor);

  const dmgDrag = damageBtn.triggerDrag();
  assert.equal(dmgDrag.stopped, true, "damage drag stops propagation to weapon row");
  assert.equal(dmgDrag.payload.type, "spycraft2.damage");
  assert.equal(dmgDrag.payload.itemUuid, pistol.uuid);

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
    dmgDrag.payload,
    skillBtn.triggerDrag().payload,
    saveBtn.triggerDrag().payload,
    abilityBtn.triggerDrag().payload,
    knowledgeBtn.triggerDrag().payload,
    aimDrag.payload,
    totalDefBtn.triggerDrag().payload,
    standUpBtn.triggerDrag().payload,
    dropProneBtn.triggerDrag().payload,
    endTurnBtn.triggerDrag().payload
  ];
  payloads.forEach((p, idx) => {
    assert.equal(onHotbarDrop(null, p, idx + 1), false, `handled drop ${p.type}/${p.action ?? ""}`);
  });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(made.length, payloads.length);
  assert.equal(made[1].name, "Vector: Pistol (Damage)");
  assert.equal(made[3].name, "Vector: Reflex");
  assert.equal(made[4].name, "Vector: Dexterity");
  assert.equal(made[5].name, "Vector: Knowledge");
  assert.equal(made[7].name, "Vector: Total Defense");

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
  const actor = makeActor("v1", "Vector", {
    rollSave: async (...args) => calls.push(["save", ...args]),
    rollAbility: async (...args) => calls.push(["ability", ...args]),
    rollKnowledge: async (...args) => calls.push(["knowledge", ...args]),
    rollDamage: async (item, opts) => calls.push(["damage", item.name, opts]),
    rollAttack: async (item, opts, commit) => calls.push(["attack", item.name, opts, typeof commit === "function"])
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

  // Own turn with 0 half actions left: player weapon macro warns and lets the attack through without commit.
  notices.length = 0;
  calls.length = 0;
  combat.combatant = cActor;
  cActor.flags.spycraft2.actions.used = 2;
  await rollFromMacro({ itemUuid: pistol.uuid }, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "attack");
  assert.equal(calls[0][3], false, "zero-action weapon macro does not charge via commit");
  assert.equal(notices.length, 1);
  assert.equal(notices[0][0], "warn");
  assert.match(notices[0][1], /no half actions left/i);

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
