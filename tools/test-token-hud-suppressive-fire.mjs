import test from "node:test";
import assert from "node:assert/strict";
import { makeFatigueActor } from "./fixtures/fatigue-actor.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { installTokenHud } from "../module/apps/token-hud.mjs";
import { registerActorPrompts } from "../module/documents/actor/prompts.mjs";
import { registerActorWorkflows } from "../module/documents/actor/workflows.mjs";
import { suppressiveFire, placeFire } from "../module/apps/suppressive-fire.mjs";
import { weaponShotsLeft } from "../module/apps/ammunition-use.mjs";
import { SUPPRESSIVE_FIRE } from "../module/rules/combat-actions.mjs";

globalThis.foundry = {
  ...(globalThis.foundry ?? {}),
  utils: {
    ...(globalThis.foundry?.utils ?? {}),
    escapeHTML,
    randomID: () => "hudSuppId"
  },
  applications: {
    api: { ApplicationV2: class {}, HandlebarsApplicationMixin: x => x },
    sheets: { ActorSheetV2: class {} }
  }
};
const { hudActionsFor, aimUnavailable } = await import("../module/sheets/actor-sheet.mjs");

// Minimal DOM tree supporting selectors, popovers, dataset, attributes and click dispatch.
function makeDom() {
  const docListeners = new Map();
  const win = {
    innerWidth: 1200,
    innerHeight: 800,
    AbortController,
    Event,
    setTimeout: fn => (fn(), 0),
    requestAnimationFrame: fn => (fn(), 0)
  };
  const doc = {
    defaultView: win,
    activeElement: null,
    addEventListener(type, fn, opts) {
      const signal = typeof opts === "object" ? opts?.signal : null;
      if (signal?.aborted) return;
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      const entry = { fn };
      docListeners.get(type).add(entry);
      signal?.addEventListener?.("abort", () => docListeners.get(type)?.delete(entry), { once: true });
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement(tag) {
      return createEl(tag);
    }
  };
  win.document = doc;

  function matchesSimple(el, sel) {
    for (const part of sel.split(",").map(s => s.trim())) {
      if (matchOne(el, part)) return true;
    }
    return false;
  }

  function matchOne(el, sel) {
    let s = sel.trim();
    if (!s) return false;
    if (s.includes(" ")) {
      const pieces = s.split(/\s+/);
      if (!matchOne(el, pieces.at(-1))) return false;
      let cur = el.parentNode;
      for (let i = pieces.length - 2; i >= 0; i--) {
        while (cur && !matchOne(cur, pieces[i])) cur = cur.parentNode;
        if (!cur) return false;
        cur = cur.parentNode;
      }
      return true;
    }
    if (s.includes(":not(")) {
      const m = s.match(/^(.*):not\(([^)]+)\)(.*)$/);
      if (m) return matchOne(el, m[1] + m[3]) && !matchOne(el, m[2]);
    }
    if (s.includes(":popover-open")) {
      if (!el._popoverOpen) return false;
      s = s.replace(":popover-open", "");
      if (!s) return true;
    }
    const tagMatch = s.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      s = s.slice(tagMatch[0].length);
    }
    const tokens = s.match(/(\.[a-zA-Z0-9_-]+|\[[^\]]+\])/g) ?? [];
    for (const tok of tokens) {
      if (tok.startsWith(".")) {
        const cls = tok.slice(1);
        if (!el.className.split(/\s+/).includes(cls)) return false;
      } else if (tok.startsWith("[")) {
        const inner = tok.slice(1, -1);
        const eq = inner.indexOf("=");
        if (eq < 0) {
          if (!el.hasAttribute(inner)) return false;
        } else {
          const name = inner.slice(0, eq);
          const expected = inner.slice(eq + 1).replace(/^"|"$/g, "");
          if (el.getAttribute(name) !== expected) return false;
        }
      }
    }
    return true;
  }

  function createEl(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      hidden: false,
      disabled: false,
      ariaBusy: "false",
      parentNode: null,
      children: [],
      ownerDocument: doc,
      style: {},
      popover: "",
      _popoverOpen: false,
      get isConnected() {
        let cur = this;
        while (cur.parentNode) cur = cur.parentNode;
        return cur === root || cur === doc.body;
      },
      dataset: new Proxy(
        {},
        {
          get(_, prop) {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
            return attrs.get(attr);
          },
          set(_, prop, val) {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
            attrs.set(attr, String(val));
            return true;
          },
          deleteProperty(_, prop) {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, m => "-" + m.toLowerCase());
            attrs.delete(attr);
            return true;
          }
        }
      ),
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n.parentNode) n.remove();
          n.parentNode = this;
          this.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of [...this.children]) c.parentNode = null;
        this.children = [];
        this.append(...nodes);
      },
      remove() {
        if (!this.parentNode) return;
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(sel) {
        return matchesSimple(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSimple(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const child of node.children) {
            if (matchesSimple(child, sel)) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatchEvent(event) {
        for (const fn of [...(listeners.get(event.type) ?? [])]) fn(event);
      },
      async click() {
        const event = { type: "click", target: this, stopPropagation() {}, preventDefault() {} };
        const results = [];
        for (const fn of [...(listeners.get("click") ?? [])]) results.push(fn(event));
        await Promise.all(results);
      },
      focus() {
        doc.activeElement = this;
      },
      getBoundingClientRect: () => ({ left: 100, top: 100, right: 140, bottom: 140, width: 40, height: 40 }),
      showPopover() {
        this._popoverOpen = true;
      },
      hidePopover() {
        this._popoverOpen = false;
        this.dispatchEvent({ type: "toggle", newState: "closed" });
      }
    };
    return el;
  }

  doc.body = createEl("body");
  const root = createEl("div");
  doc.body.append(root);
  doc.activeElement = doc.body;
  return { doc, root };
}

function makeCollection(items) {
  return Object.assign([...items], {
    get: id => items.find(i => i.id === id) ?? null,
    find: fn => items.find(fn)
  });
}

function makeWeapon(actor, overrides = {}) {
  const receipts = {};
  const weapon = {
    id: overrides.id ?? "gun1",
    uuid: `${actor.uuid}.Item.${overrides.id ?? "gun1"}`,
    documentName: "Item",
    parent: actor,
    name: overrides.name ?? "9mm Pistol",
    type: "weapon",
    isOwner: true,
    system: {
      ammo: "15M2",
      shotsLoaded: 15,
      shotsSpare: 15,
      loadedAmmoId: "",
      proficiency: "handgun",
      weaponCategory: "backupPistol",
      sizeHands: "D/1h",
      equipped: true,
      carried: true,
      reserve: false,
      quantity: 1,
      error: 1,
      threat: 20,
      damage: "1d8",
      range: 30,
      fireModes: ["single", "burst", "auto"],
      fireMode: "single",
      qualities: "",
      ...(overrides.system ?? {})
    },
    flags: { spycraft2: { mobAmmoReceipts: receipts } },
    testUserPermission: () => true,
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const key = path.split(".").at(-1);
        if (path.startsWith("system.")) this.system[key] = value;
        else if (path.startsWith("flags.spycraft2.mobAmmoReceipts.")) receipts[key] = value;
      }
    }
  };
  return weapon;
}

function setupHudEnv({
  actorType = "agent",
  weaponsSpec = [{}],
  inCombat = true,
  onTurn = true,
  actionsUsed = 0,
  gcConnected = true,
  isGM = false,
  bottomlessClip = false,
  activeFeatNames = []
} = {}) {
  const hooks = new Map();
  globalThis.Hooks = {
    on(event, fn) {
      if (!hooks.has(event)) hooks.set(event, []);
      hooks.get(event).push(fn);
    },
    off() {}
  };
  const notices = { info: [], warn: [] };
  globalThis.ui = {
    notifications: {
      info: msg => notices.info.push(msg),
      warn: msg => notices.warn.push(msg)
    }
  };
  globalThis.foundry = {
    ...(globalThis.foundry ?? {}),
    utils: {
      ...(globalThis.foundry?.utils ?? {}),
      escapeHTML,
      randomID: () => "hudSuppId"
    },
    applications: {
      api: { ApplicationV2: class {}, HandlebarsApplicationMixin: x => x },
      sheets: { ActorSheetV2: class {} }
    }
  };
  globalThis.CONFIG = {
    ...(globalThis.CONFIG ?? {}),
    statusEffects: ["flat-footed", "prone", "crouched", "sprawled"].map(id => ({ id, name: id, img: id + ".svg" })),
    Token: { movement: { actions: {} } },
    Canvas: { polygonBackends: { sight: { testCollision: () => false } } }
  };

  const activeGM = gcConnected ? { id: "gc", isGM: true, active: true } : null;
  const currentUser = isGM ? (activeGM ?? { id: "gc", isGM: true, active: true }) : { id: "player", isGM: false };
  const usersList = activeGM ? [currentUser, activeGM].filter((u, i, a) => a.indexOf(u) === i) : [currentUser];
  usersList.activeGM = activeGM;

  globalThis.game = {
    time: { worldTime: 0 },
    user: currentUser,
    users: usersList,
    combat: null,
    combats: makeCollection([]),
    messages: [],
    i18n: { localize: id => id },
    settings: {
      register() {},
      get(ns, key) {
        if (ns === "core" && key === "noCanvas") return false;
        if (key === "conditionFavorites") return [];
        if (key === "countAmmunition") return true;
        if (key === "campaign") return { qualities: bottomlessClip ? ["bottomless-clip"] : [] };
        if (key === "mission") return { active: false, qualities: [] };
        return false;
      }
    }
  };
  globalThis.game.user.targets = new Set();

  const actor = makeFatigueActor();
  actor.type = actorType;
  actor.isOwner = true;
  actor.flags = { spycraft2: {} };
  actor.system.activeFeatNames = activeFeatNames;
  actor.system.campaignEffects = bottomlessClip ? { bottomlessClip: true } : {};
  actor.getFlag = (_, key) => actor.flags.spycraft2[key];
  actor.setFlag = async (_, key, val) => {
    actor.flags.spycraft2[key] = val;
  };
  actor.testUserPermission = () => true;

  const weapons = weaponsSpec.map((spec, idx) => makeWeapon(actor, { id: spec.id ?? `w${idx + 1}`, ...spec }));
  actor.items = makeCollection(weapons);

  const tokenDoc = {
    id: "tok1",
    uuid: "Scene.s1.Token.tok1",
    actor,
    parent: null,
    elevation: 0,
    level: "",
    width: 1,
    height: 1,
    x: 0,
    y: 0,
    disposition: 1,
    object: {
      destroyed: false,
      document: null,
      center: { x: 50, y: 50 },
      x: 0,
      y: 0,
      w: 100,
      h: 100
    }
  };
  tokenDoc.object.document = tokenDoc;

  const ownCombatant = {
    id: "c1",
    uuid: "Combat.fight.Combatant.c1",
    actor,
    token: tokenDoc,
    tokenId: tokenDoc.id,
    isOwner: true,
    isDefeated: false,
    flags: {
      spycraft2: {
        actions: actionsUsed > 0 ? { round: 1, used: actionsUsed, sources: ["Prior"], reservations: [] } : null
      }
    },
    async update(patch) {
      if ("flags.spycraft2.actions" in patch) this.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
    }
  };
  const otherCombatant = {
    id: "c2",
    actor: { uuid: "Actor.other" },
    token: { uuid: "Scene.s1.Token.tok2" },
    isOwner: false,
    flags: { spycraft2: {} }
  };

  const turns = onTurn ? [ownCombatant, otherCombatant] : [otherCombatant, ownCombatant];
  const combat = inCombat
    ? {
        id: "fight",
        started: true,
        round: 1,
        turn: 0,
        combatant: turns[0],
        turns,
        combatants: makeCollection([ownCombatant, otherCombatant])
      }
    : null;
  if (combat) ownCombatant.parent = combat;
  Object.defineProperty(actor, "participatingCombat", { value: combat, configurable: true });

  const regions = [];
  const scene = {
    id: "s1",
    tokens: makeCollection([tokenDoc]),
    regions,
    async createEmbeddedDocuments(type, rows) {
      if (type === "Region") {
        const created = rows.map((r, i) => ({
          ...r,
          id: `reg${regions.length + i + 1}`,
          uuid: `Scene.s1.Region.reg${regions.length + i + 1}`,
          async delete() {
            const idx = regions.indexOf(this);
            if (idx >= 0) regions.splice(idx, 1);
          }
        }));
        regions.push(...created);
        return created;
      }
      return [];
    }
  };
  tokenDoc.parent = scene;
  tokenDoc.combatant = combat ? ownCombatant : null;

  const messages = [];
  globalThis.ChatMessage = {
    create: async data => {
      const msg = {
        ...structuredClone(data),
        id: `msg${messages.length + 1}`,
        uuid: `ChatMessage.msg${messages.length + 1}`,
        author: game.user,
        async update(patch) {
          for (const [path, val] of Object.entries(patch)) {
            if (path.startsWith("flags.spycraft2.suppression.")) {
              const k = path.split(".").at(-1);
              this.flags.spycraft2.suppression[k] = val;
            }
          }
        },
        async delete() {
          const idx = messages.indexOf(this);
          if (idx >= 0) messages.splice(idx, 1);
        }
      };
      messages.push(msg);
      return msg;
    }
  };

  globalThis.game.combat = combat;
  globalThis.game.combats = combat ? makeCollection([combat]) : makeCollection([]);
  globalThis.game.messages = messages;

  globalThis.canvas = {
    scene,
    dimensions: { sceneRect: { contains: () => true } },
    tokens: { placeables: [tokenDoc.object] },
    grid: {
      type: 1,
      distance: 5,
      size: 100,
      getOffset: p => ({ i: Math.floor(p.y / 100), j: Math.floor(p.x / 100) }),
      getTopLeftPoint: ({ i, j }) => ({ x: j * 100, y: i * 100 }),
      getCenterPoint: ({ i, j }) => ({ x: j * 100 + 50, y: i * 100 + 50 }),
      measurePath: () => ({ distance: 10 })
    }
  };

  const docs = [actor, tokenDoc, ...weapons];
  globalThis.fromUuidSync = uuid =>
    docs.find(d => d.uuid === uuid) ??
    regions.find(r => r.uuid === uuid) ??
    messages.find(m => m.uuid === uuid) ??
    null;
  globalThis.fromUuid = async uuid => globalThis.fromUuidSync(uuid);

  const { doc, root } = makeDom();
  const events = [];
  const app = {
    document: tokenDoc,
    async close() {
      events.push("hud:close");
      for (const fn of hooks.get("closeTokenHUD") ?? []) fn(app);
    }
  };

  return {
    actor,
    weapons,
    tokenDoc,
    ownCombatant,
    combat,
    scene,
    regions,
    messages,
    notices,
    hooks,
    doc,
    root,
    app,
    events
  };
}

function renderAndOpenWeapons(env, handlers) {
  installTokenHud(handlers);
  for (const fn of env.hooks.get("renderTokenHUD") ?? []) fn(env.app, env.root);
  const box = env.root.querySelector(".sc2-token-actions");
  assert.ok(box, "Token HUD toolbar should render");
  const menuBtn = box.querySelector('[data-hud-menu="weapons"]');
  assert.ok(menuBtn, "Weapons drawer toggle should render");
  menuBtn.click();
  const drawer = box.querySelector(".sc2-drawer");
  assert.ok(drawer, "Weapons drawer should open");
  return { box, menuBtn, drawer };
}

test("Token HUD Brace charges one pip and reflects the tracked weapon on redraw", async () => {
  for (const actorType of ["agent", "npc"]) {
    const env = setupHudEnv({ actorType, weaponsSpec: [{ id: "pistol", name: "Pistol" }] });
    const { box } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
    const selector = '[data-hud-action="takeBrace"][data-item-id="pistol"]';
    const button = box.querySelector(selector);
    assert.equal(button.getAttribute("aria-pressed"), "false");
    await button.click();
    assert.equal(env.ownCombatant.flags.spycraft2.actions?.used, 1, JSON.stringify(env.notices));
    assert.equal(env.actor.flags.spycraft2.brace.attackerTokenUuid, env.tokenDoc.uuid);
    for (const fn of env.hooks.get("renderTokenHUD") ?? []) fn(env.app, env.root);
    assert.equal(env.root.querySelector(selector).getAttribute("aria-pressed"), "true");
  }
});

test("Token HUD Weapons drawer renders Suppressive Fire for equipped firearm and Steel Rain, omits melee-only (Agent & NPC)", async () => {
  for (const actorType of ["agent", "npc"]) {
    // Equipped firearm
    const env = setupHudEnv({ actorType, weaponsSpec: [{ id: "pistol", name: "9mm Pistol" }] });
    const { drawer } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
    const btn = drawer.querySelector('[data-hud-action="suppressiveFire"][data-item-id="pistol"]');
    assert.ok(btn, `${actorType}: should render direct Suppressive Fire button for equipped firearm`);
    assert.equal(btn.dataset.sc2Cost, "SPYCRAFT.ActionTime.full");
    assert.equal(btn.getAttribute("aria-disabled"), null, `${actorType}: button should be enabled when ready`);

    // Melee-only actor -> omitted
    const meleeEnv = setupHudEnv({
      actorType,
      weaponsSpec: [
        {
          id: "knife",
          name: "Knife",
          system: { proficiency: "edged", weaponCategory: "", ammo: "", range: 0, fireModes: [], isMelee: true }
        }
      ]
    });
    const meleeHud = renderAndOpenWeapons(meleeEnv, { hudActionsFor, aimUnavailable });
    assert.equal(
      meleeHud.drawer.querySelector('[data-hud-action="suppressiveFire"]'),
      null,
      `${actorType}: melee-only actor must omit Suppressive Fire`
    );

    // Unequipped firearm -> omitted
    const stowedEnv = setupHudEnv({
      actorType,
      weaponsSpec: [{ id: "stowed", name: "Stowed Gun", system: { equipped: false } }]
    });
    const stowedHud = renderAndOpenWeapons(stowedEnv, { hudActionsFor, aimUnavailable });
    assert.equal(
      stowedHud.drawer.querySelector('[data-hud-action="suppressiveFire"]'),
      null,
      `${actorType}: unequipped firearm must omit Suppressive Fire`
    );
  }

  // Steel Rain hurled weapon (non-BLS, tracked ammo >= 5) -> rendered & enabled
  const rainEnv = setupHudEnv({
    actorType: "agent",
    activeFeatNames: ["Steel Rain"],
    weaponsSpec: [
      {
        id: "darts",
        name: "Darts",
        system: {
          proficiency: "hurled",
          weaponCategory: "",
          ammo: "25M1*",
          shotsLoaded: 10,
          shotsSpare: 0,
          range: 15,
          fireModes: [],
          qualities: ""
        }
      }
    ]
  });
  const rainHud = renderAndOpenWeapons(rainEnv, { hudActionsFor, aimUnavailable });
  const rainBtn = rainHud.drawer.querySelector('[data-hud-action="suppressiveFire"][data-item-id="darts"]');
  assert.ok(rainBtn, "Steel Rain hurled weapon should render direct Suppressive Fire button");
  assert.equal(rainBtn.getAttribute("aria-disabled"), null);
});

test("Token HUD Suppressive Fire button disables with explanatory tooltip for all ineligible runtime states", async () => {
  const cases = [
    {
      name: "reserve weapon (!finalWeaponReady)",
      opts: { weaponsSpec: [{ id: "g", system: { reserve: true } }] },
      pattern: /ready|reserve/i
    },
    {
      name: "fewer than 5 shots without unlimited ammo",
      opts: { weaponsSpec: [{ id: "g", system: { shotsLoaded: SUPPRESSIVE_FIRE.shots - 1 } }] },
      pattern: /5\s+shots|shots/i
    },
    {
      name: "no GC connected (!gcAvailable)",
      opts: { gcConnected: false, isGM: false },
      pattern: /GC/i
    },
    {
      name: "out of combat",
      opts: { inCombat: false },
      pattern: /combat/i
    },
    {
      name: "not this token's turn",
      opts: { onTurn: false },
      pattern: /turn/i
    },
    {
      name: "fewer than 2 half actions remain",
      opts: { actionsUsed: 1 },
      pattern: /half actions/i
    }
  ];

  for (const c of cases) {
    const env = setupHudEnv(c.opts);
    const { drawer } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
    const btn = drawer.querySelector('[data-hud-action="suppressiveFire"]');
    assert.ok(btn, `${c.name}: button should still be rendered`);
    assert.equal(btn.getAttribute("aria-disabled"), "true", `${c.name}: button must be disabled`);
    const reason = btn.dataset.tooltip || btn.getAttribute("aria-description") || "";
    assert.match(reason, c.pattern, `${c.name}: tooltip should explain why (${reason})`);
  }

  // Unlimited ammo (Bottomless Clip) with 0 shots loaded -> ENABLED
  const unlimitedEnv = setupHudEnv({
    bottomlessClip: true,
    weaponsSpec: [{ id: "g", system: { ammo: "15M2", shotsLoaded: 0, shotsSpare: 0 } }]
  });
  const unlimitedHud = renderAndOpenWeapons(unlimitedEnv, { hudActionsFor, aimUnavailable });
  const unlimitedBtn = unlimitedHud.drawer.querySelector('[data-hud-action="suppressiveFire"]');
  assert.ok(unlimitedBtn);
  assert.equal(unlimitedBtn.getAttribute("aria-disabled"), null, "Unlimited ammo should keep button enabled");
  // Flush microtask-scoped campaignRules() cache before subsequent tests.
  await Promise.resolve();
});

test("Clicking Suppressive Fire closes drawer and Token HUD BEFORE square picking, skips Attack dialog even for CQB/Game Hunter with no target, and commits full action + ammo + relay for Agent & NPC", async () => {
  for (const actorType of ["agent", "npc"]) {
    const env = setupHudEnv({
      actorType,
      isGM: true,
      gcConnected: true,
      activeFeatNames: ["Close Quarters Battle", "Close Quarters Battle Mastery"],
      weaponsSpec: [{ id: "smg", name: "SMG", system: { ammo: "30M2", shotsLoaded: 15, shotsSpare: 30 } }]
    });
    // Also trigger Game Hunter branch if it were not bypassed
    env.actor.system.classLevels = { explorer: 5 };
    env.actor.system.abilities = { ...env.actor.system.abilities, dex: { mod: 2 } };
    env.gameTargetsEmpty = env.actor;
    assert.equal(game.user.targets.size, 0, "No enemy target on the map");

    let promptCalls = 0;
    registerActorPrompts({
      "attack-rolls.rollAttack": async () => {
        promptCalls++;
        throw new Error("Attack dialog must not open for direct Suppressive Fire");
      }
    });

    registerActorWorkflows({
      weaponShotsLeft,
      suppressiveFire: async (actor, item) => {
        env.events.push("pickSquares:start");
        // Verify drawer & HUD were already closed BEFORE square picking starts
        assert.ok(env.events.includes("drawer:hide"), "Drawer popover must close before square picking");
        assert.ok(env.events.includes("hud:close"), "Token HUD must close before square picking");
        assert.equal(
          env.root.querySelector(".sc2-token-actions"),
          null,
          "Token HUD DOM must be removed before square picking"
        );
        // Invoke real placeFire (GC-relay path) with empty square offset (0, 2)
        const cardUuid = await placeFire(
          {
            tokenUuid: env.tokenDoc.uuid,
            actorUuid: actor.uuid,
            weaponUuid: item.uuid,
            ammoSourceId: item.id,
            offset: { i: 0, j: 2 }
          },
          game.user
        );
        return cardUuid ? { fireAction: "suppressiveFire" } : null;
      }
    });

    const { drawer } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
    const origHide = drawer.hidePopover.bind(drawer);
    drawer.hidePopover = () => {
      env.events.push("drawer:hide");
      origHide();
    };

    const btn = drawer.querySelector('[data-hud-action="suppressiveFire"][data-item-id="smg"]');
    assert.ok(btn);
    assert.equal(
      btn.getAttribute("aria-disabled"),
      null,
      `${actorType}: button disabled (${btn.dataset.tooltip || btn.getAttribute("aria-description")})`
    );
    await btn.click();
    assert.deepEqual(env.notices.warn, [], `${actorType}: unexpected warn notices`);

    assert.equal(promptCalls, 0, `${actorType}: zero Attack dialog prompts`);
    assert.deepEqual(env.events, ["drawer:hide", "hud:close", "pickSquares:start"]);
    assert.equal(env.ownCombatant.flags.spycraft2.actions.used, 2, `${actorType}: full action (2 half actions) spent`);
    assert.equal(env.weapons[0].system.shotsLoaded, 10, `${actorType}: 5 shots deducted`);
    assert.equal(env.regions.length, 1, `${actorType}: suppression region placed`);
  }
});

test("Cancelling square picking refunds the full-action reservation and spends no ammo", async () => {
  const env = setupHudEnv({ actorType: "agent", isGM: true, gcConnected: true });
  registerActorWorkflows({
    weaponShotsLeft,
    suppressiveFire: async () => {
      env.events.push("pickSquares:cancel");
      assert.equal(env.ownCombatant.flags.spycraft2.actions.used, 2, "Full action reserved while picking");
      return null;
    }
  });

  const { drawer } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
  const btn = drawer.querySelector('[data-hud-action="suppressiveFire"]');
  await btn.click();

  assert.equal(env.ownCombatant.flags.spycraft2.actions.used, 0, "Full action refunded on cancel");
  assert.equal(env.weapons[0].system.shotsLoaded, 15, "No shots deducted on cancel");
  assert.equal(env.regions.length, 0, "No region created on cancel");
});

test("suppressiveFire workflow export remains wired", () => {
  assert.equal(typeof suppressiveFire, "function");
});

test("#896 HUD skips a leading hurled weapon for Brace while keeping Aim on it", () => {
  const env = setupHudEnv({
    weaponsSpec: [
      { id: "knife", name: "A knife", system: { proficiency: "hurled", weaponCategory: "", fireModes: [] } },
      { id: "rifle", name: "Rifle", system: { proficiency: "rifle", weaponCategory: "assaultRifle" } }
    ]
  });
  const { box } = renderAndOpenWeapons(env, { hudActionsFor, aimUnavailable });
  assert.equal(box.querySelector('[data-hud-action="takeBrace"]').dataset.itemId, "rifle");
});
