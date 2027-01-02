import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { summaryText, needsAsyncTipSummary } from "../module/sheets/rule-tips.mjs";
import { createLazySheets } from "../module/sheets/lazy-sheets.mjs";
import { installPendingCardCue } from "../module/apps/pending-card-cue.mjs";
import { readyRefreshActors } from "../module/services/refresh.mjs";

test("P1-1: external updates evict stale inactive tab DOM so form submission cannot overwrite newer data", async () => {
  const before = { foundry: globalThis.foundry, CONFIG: globalThis.CONFIG };
  try {
    globalThis.foundry = {
      applications: {
        api: { ApplicationV2: class {}, HandlebarsApplicationMixin: B => B },
        sheets: {
          ActorSheetV2: class {
            _configureRenderParts() {
              return {
                play: { template: "systems/spycraft2/templates/actor/agent-main.hbs", templates: [] },
                skills: { template: "systems/spycraft2/templates/actor/agent-skills.hbs", templates: [] }
              };
            }
            _configureRenderOptions(options) {
              options.parts ??= ["rail", "track", "tabs", "play", "skills", "gear", "abilities", "dossier"];
              options._configuredParts = this._configureRenderParts(options);
            }
          }
        }
      },
      utils: { escapeHTML }
    };
    globalThis.CONFIG = { SPYCRAFT };
    const { SpycraftAgentSheet } = await import("../module/sheets/actor-sheet.mjs");
    const sheet = Object.create(SpycraftAgentSheet.prototype);
    sheet.tabGroups = { primary: "play" };
    sheet._renderedTabs = new Set(["play", "skills"]);
    sheet._dirtyTabs = new Set();
    let cleared = false;
    const skillsSection = {
      dataset: {},
      children: [{ name: "system.progression.0.skills.sneak", value: "1" }],
      replaceChildren() {
        this.children = [];
        cleared = true;
      }
    };
    sheet.parts = { skills: skillsSection };
    const options = { isFirstRender: false };
    sheet._configureRenderOptions(options);
    assert.equal(cleared, true, "stale inactive skills tab DOM is cleared immediately");
    assert.equal(skillsSection.dataset.sc2LazyTab, "1");
    assert.equal(sheet._renderedTabs.has("skills"), false);
    assert.equal(sheet._dirtyTabs.has("skills"), true);
    assert.ok(!options.parts.includes("skills"), "inactive tab is not re-rendered while hidden");

    // PR-939 P2: starting combat while editing Skills transitions to Play BEFORE filtering parts and removes .active.
    const removedClasses = [];
    const activeSkillsSection = {
      dataset: {},
      classList: {
        remove(cls) {
          removedClasses.push(cls);
        }
      },
      replaceChildren() {}
    };
    sheet.actor = { participatingCombat: { id: "combat-99", started: true } };
    sheet._editMode = true;
    sheet._playTurnedFor = null;
    sheet.tabGroups = { primary: "skills" };
    sheet._renderedTabs = new Set(["skills"]);
    sheet.parts = { skills: activeSkillsSection };
    const combatOpts = { isFirstRender: false };
    sheet._configureRenderOptions(combatOpts);
    assert.equal(sheet.tabGroups.primary, "play", "combat start switches primary tab to play before part selection");
    assert.ok(combatOpts.parts.includes("play"), "play tab is included in rendered parts on combat start");
    assert.ok(!combatOpts.parts.includes("skills"), "old inactive skills tab is filtered out");
    assert.ok(removedClasses.includes("active"), "evicted inactive tab has .active class removed");
    assert.equal(
      combatOpts._configuredParts.play.template,
      "systems/spycraft2/templates/actor/agent-main.hbs",
      "_configureRenderParts runs after combat transition so play keeps its real template"
    );
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.CONFIG = before.CONFIG;
  }
});

test("P1-2: nested sections and quoted '>' attributes inside secret blocks never leak", () => {
  const html =
    '<p>Public intro.</p><section data-note="a>b" class="secret"><p>Hidden top</p><section class="nested"><p>Nested</p></section><p>Trailing secret text</p></section><p>Public outro.</p>';
  assert.equal(needsAsyncTipSummary(html), true);
  const text = summaryText(html);
  assert.ok(text.includes("Public intro."), "keeps public prefix");
  assert.ok(text.includes("Public outro."), "keeps public suffix");
  assert.ok(!text.includes("Hidden top"), "strips secret prefix");
  assert.ok(!text.includes("Nested"), "strips nested section inside secret");
  assert.ok(!text.includes("Trailing secret text"), "strips text after nested section inside secret");
});

test("P1-2 & P2-4: SpycraftBrowser routes secret previews through fromUuid+enrich and hydrates .preview-text", async () => {
  const before = {
    foundry: globalThis.foundry,
    game: globalThis.game,
    fromUuid: globalThis.fromUuid,
    DOMParser: globalThis.DOMParser,
    CSS: globalThis.CSS
  };
  try {
    globalThis.CSS = { escape: s => String(s) };
    globalThis.foundry = {
      applications: {
        api: { ApplicationV2: class {}, HandlebarsApplicationMixin: B => B },
        ux: {
          TextEditor: {
            implementation: {
              async enrichHTML(html, opts) {
                return opts?.secrets ? html : String(html).replace(/<section class="secret">[\s\S]*<\/section>/g, "");
              }
            }
          }
        }
      },
      utils: { escapeHTML }
    };
    globalThis.game = { user: { isGM: false }, packs: new Map() };
    let fromUuidCalls = 0;
    globalThis.fromUuid = async uuid => {
      fromUuidCalls += 1;
      return {
        uuid,
        name: "Secret Gear",
        img: "icons/gear.webp",
        isOwner: false,
        system: { description: '<p>Visible</p><section class="secret"><p>GC only</p></section>' }
      };
    };
    const { SpycraftBrowser } = await import("../module/apps/browser.mjs");
    const browser = Object.create(SpycraftBrowser.prototype);
    browser.itemType = "gear";
    browser.selected = "Compendium.spycraft2.gear.Item.1";
    browser.rendered = true;
    const rows = [
      {
        uuid: "Compendium.spycraft2.gear.Item.1",
        name: "Secret Gear",
        extra: "Caliber I",
        _img: "icons/gear.webp",
        _rawDescription: '<p>Visible</p><section class="secret"><p>GC only</p></section>'
      }
    ];
    browser._allRows = rows;
    // First-open preview must defer instead of exposing raw secret HTML directly.
    const initial = await browser._preparePreview(rows, { deferFetch: true });
    assert.equal(initial.description, "");
    assert.equal(browser._pendingPreviewHydrate, rows[0].uuid);
    assert.equal(fromUuidCalls, 0);

    // Hydration writes into `.preview-text` (matching browser-preview.hbs) with secrets stripped.
    let replacedNodes = null;
    const previewTextEl = {
      replaceChildren(...nodes) {
        replacedNodes = nodes;
      }
    };
    globalThis.DOMParser = class {
      parseFromString(str) {
        return { body: { childNodes: [str] } };
      }
    };
    browser.element = {
      querySelector(sel) {
        if (sel.includes(".browser-preview")) {
          return {
            querySelector(inner) {
              return inner === ".preview-text" ? previewTextEl : null;
            }
          };
        }
        return null;
      }
    };
    browser._resultsContext = { preview: initial };
    await browser._hydratePendingPreview(rows[0].uuid);
    assert.equal(fromUuidCalls, 1);
    assert.ok(Array.isArray(replacedNodes) && replacedNodes.length === 1);
    assert.ok(replacedNodes[0].includes("Visible"));
    assert.ok(!replacedNodes[0].includes("GC only"));
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.game = before.game;
    globalThis.fromUuid = before.fromUuid;
    globalThis.DOMParser = before.DOMParser;
    globalThis.CSS = before.CSS;
  }
});

test("P2-5: level-3 Personal Lieutenant has Lifestyle 0 during prerequisite evaluation and cannot qualify for Safe House", () => {
  const sys = {
    abilities: {
      str: { base: 10 },
      dex: { base: 10 },
      con: { base: 10 },
      int: { base: 10 },
      wis: { base: 10 },
      cha: { base: 12 }
    },
    progression: [
      { classId: "soldier", skills: {} },
      { classId: "soldier", skills: {} },
      { classId: "soldier", skills: {} }
    ],
    wealthAllocation: { lifestyle: 3, possessions: 0, spendingCash: 0 },
    companionOf: { feat: "Personal Lieutenant", ownerUuid: "Actor.owner" },
    proficiencies: {},
    misc: {}
  };
  const items = [
    {
      id: "cls1",
      name: "Soldier",
      type: "class",
      system: {
        identifier: "soldier",
        skillPoints: 4,
        vitalityDie: 10,
        classSkills: [],
        table: [
          { level: 1, bab: 1, fort: 2, ref: 1, will: 0, defense: 1, initiative: 1, wealth: 1 },
          { level: 2, bab: 2, fort: 3, ref: 2, will: 0, defense: 2, initiative: 2, wealth: 2 },
          { level: 3, bab: 3, fort: 3, ref: 2, will: 1, defense: 3, initiative: 2, wealth: 3 }
        ],
        bonuses: []
      }
    },
    {
      id: "feat1",
      name: "Safe House",
      type: "feat",
      system: {
        tree: "style",
        featKind: "permanent",
        prerequisites: { lifestyle: 3 },
        bonuses: []
      }
    }
  ];
  computeAgent(sys, items, SPYCRAFT);
  assert.equal(sys.wealth.lifestyle.rank, 0);
  assert.equal(
    sys.activeFeatSelections.some(f => f.id === "feat1"),
    false,
    "Personal Lieutenant must fail Lifestyle 3 prerequisite and not activate Safe House"
  );
  assert.ok(
    sys.warnings.some(w => /Safe House/i.test(w)),
    "Personal Lieutenant must report unmet Safe House prerequisite warning"
  );
});

test("P2-7: pre-ready AgentData preparation flags _sc2NeedsReadyRefresh when undermined.combatId is set", async () => {
  const before = { foundry: globalThis.foundry, game: globalThis.game, CONFIG: globalThis.CONFIG };
  try {
    const Field = class {
      constructor(opts = {}) {
        this.options = opts;
      }
    };
    globalThis.foundry = {
      abstract: { TypeDataModel: class {} },
      data: {
        fields: {
          ArrayField: Field,
          BooleanField: Field,
          HTMLField: Field,
          NumberField: Field,
          ObjectField: Field,
          SchemaField: Field,
          StringField: Field
        }
      },
      utils: { deepClone: v => structuredClone(v) }
    };
    globalThis.CONFIG = { SPYCRAFT };
    globalThis.game = {
      ready: false,
      actors: new Map(),
      combats: new Map(),
      settings: { get: () => ({}) }
    };
    const { AgentData } = await import("../module/data/actor.mjs");
    const data = Object.assign(Object.create(AgentData.prototype), {
      parent: { id: "a1", items: [], effects: [], statuses: new Set(), flags: {} },
      abilities: {
        str: { base: 10 },
        dex: { base: 10 },
        con: { base: 10 },
        int: { base: 10 },
        wis: { base: 10 },
        cha: { base: 10 }
      },
      progression: [],
      proficiencies: {},
      misc: {},
      actionDice: { value: 3 },
      vitality: { value: 10 },
      wounds: { value: 10 },
      undermined: { combatId: "combat-1", round: 1, penalty: 2 }
    });
    data.prepareDerivedData();
    assert.equal(data._sc2NeedsReadyRefresh, true);
    const agentDoc = { id: "a1", uuid: "Actor.a1", type: "agent", system: data };
    const selected = readyRefreshActors({ actors: [agentDoc], combats: [], worldActors: [agentDoc] });
    assert.deepEqual(
      selected.map(a => a.id),
      ["a1"],
      "readyRefreshActors includes undermined agents even outside the combatant list"
    );
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.game = before.game;
    globalThis.CONFIG = before.CONFIG;
  }
});

test("P2-8: startup pending-card catch-up awaits lazy chat controls when Spycraft cards exist", async () => {
  const before = { Hooks: globalThis.Hooks, game: globalThis.game, ui: globalThis.ui };
  try {
    const hooks = {};
    globalThis.Hooks = {
      once: (name, fn) => (hooks[name] = fn),
      on: () => {}
    };
    const infos = [];
    globalThis.ui = { notifications: { info: msg => infos.push(msg) } };
    globalThis.game = {
      user: { id: "u1", isGM: false },
      combat: null,
      messages: [{ id: "m1", visible: true, timestamp: 100, flags: { spycraft2: { checkKind: "attack" } } }]
    };
    let loaded = false;
    let loadCalls = 0;
    installPendingCardCue({
      primaryStep: () => (loaded ? "Roll damage" : null),
      isPrimaryStepReady: () => loaded,
      loadPrimaryStep: async () => {
        loadCalls += 1;
        loaded = true;
      }
    });
    hooks["spycraft2.ready"]();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(loadCalls, 1);
    assert.equal(infos.length, 1);
    assert.ok(infos[0].includes("Roll damage"));

    // Empty startup must NOT defer a late catch-up scan that would announce a post-startup card.
    const lateInfos = [];
    let readyCallback = null;
    globalThis.ui = { notifications: { info: msg => lateInfos.push(msg) } };
    globalThis.game = { user: { id: "u1", isGM: false }, combat: null, messages: [] };
    installPendingCardCue({
      primaryStep: () => "Roll damage",
      isPrimaryStepReady: () => false,
      onPrimaryStepReady: fn => (readyCallback = fn),
      loadPrimaryStep: async () => {}
    });
    hooks["spycraft2.ready"]();
    globalThis.game.messages.push({ id: "m-new", visible: true, timestamp: 200, flags: { spycraft2: {} } });
    readyCallback?.();
    assert.equal(readyCallback, null, "empty startup registers no deferred catch-up listener");
    assert.equal(lateInfos.length, 0);
  } finally {
    globalThis.Hooks = before.Hooks;
    globalThis.game = before.game;
    globalThis.ui = before.ui;
  }
});

test("P3-1: concurrent first renders on a lazy sheet proxy construct only one real sheet instance", async () => {
  const before = { foundry: globalThis.foundry };
  try {
    globalThis.foundry = {
      applications: {
        api: { ApplicationV2: class {} },
        sheets: { ActorSheetV2: class {}, ItemSheetV2: class {} }
      }
    };
    let constructed = 0;
    let rendered = 0;
    class RealAgentSheet {
      constructor() {
        constructed += 1;
      }
      async render() {
        rendered += 1;
        return this;
      }
    }
    const { SpycraftAgentSheet } = createLazySheets(
      () =>
        new Promise(resolve => setTimeout(() => resolve({ actorSheet: { SpycraftAgentSheet: RealAgentSheet } }), 10))
    );
    const doc = { _sheet: null };
    const proxy = new SpycraftAgentSheet({ document: doc });
    proxy.document = doc;
    const [r1, r2] = await Promise.all([proxy.render({ force: true }), proxy.render({ force: true })]);
    assert.equal(constructed, 1, "only one real sheet instance is constructed across concurrent renders");
    assert.equal(rendered, 2);
    assert.strictEqual(r1, r2);
    assert.strictEqual(doc._sheet, r1);
  } finally {
    globalThis.foundry = before.foundry;
  }
});

test("PR-938 P2: lazy sheet proxy forwards element/rendered/position/tabGroups/methods and focusOpenedSheet focuses after first-render upgrade", async () => {
  const before = { foundry: globalThis.foundry, game: globalThis.game };
  try {
    class FakeBaseSheet {
      constructor() {
        this.position = { width: 500 };
        this.tabGroups = { primary: "play" };
      }
    }
    globalThis.foundry = {
      applications: {
        api: { ApplicationV2: FakeBaseSheet },
        sheets: { ActorSheetV2: FakeBaseSheet, ItemSheetV2: FakeBaseSheet }
      }
    };
    globalThis.game = { combat: null };
    let focused = false;
    let closed = false;
    const primaryButton = {
      getClientRects: () => [{ width: 40, height: 28 }],
      focus() {
        focused = true;
      },
      scrollIntoView() {}
    };
    class RealAgentSheet extends FakeBaseSheet {
      constructor() {
        super();
        this.rendered = false;
        this.element = null;
        this.position = { width: 820 };
        this.tabGroups = { primary: "skills" };
      }
      async render() {
        this.rendered = true;
        this.element = {
          querySelectorAll(sel) {
            return sel.includes("button:not([disabled])") ? [primaryButton] : [];
          }
        };
        return this;
      }
      close() {
        closed = true;
        return true;
      }
    }
    const { SpycraftAgentSheet } = createLazySheets(async () => ({
      actorSheet: { SpycraftAgentSheet: RealAgentSheet }
    }));
    const actor = { uuid: "Actor.a1", _sheet: null };
    const proxy = new SpycraftAgentSheet({ document: actor });
    proxy.document = actor;
    actor._sheet = proxy;
    Object.defineProperty(actor, "sheet", {
      get() {
        return this._sheet;
      },
      configurable: true
    });
    const { focusOpenedSheet } = await import("../module/apps/keybindings-core.mjs");
    assert.equal(focusOpenedSheet(actor), true);
    await new Promise(r => setTimeout(r, 0));
    assert.equal(focused, true, "focusOpenedSheet focuses primary control on the upgraded sheet");
    assert.equal(proxy.rendered, true, "proxy forwards .rendered to upgraded sheet");
    assert.strictEqual(proxy.element, actor.sheet.element, "proxy forwards .element to upgraded sheet");
    assert.equal(proxy.position.width, 820, "proxy forwards .position to upgraded sheet");
    assert.equal(proxy.tabGroups.primary, "skills", "proxy forwards .tabGroups to upgraded sheet");
    proxy.tabGroups = { primary: "gear" };
    assert.equal(actor.sheet.tabGroups.primary, "gear", "proxy writes .tabGroups through to upgraded sheet");
    assert.equal(proxy.close(), true, "proxy forwards .close() to upgraded sheet");
    assert.equal(closed, true);
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.game = before.game;
  }
});

test("PR-942 P2: getCachedPackIndex separates description-less open cache from description search cache", async () => {
  const before = { foundry: globalThis.foundry, Hooks: globalThis.Hooks };
  try {
    globalThis.Hooks = { on: () => {}, once: () => {} };
    globalThis.foundry = {
      applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: B => B } },
      utils: { escapeHTML }
    };
    const { getCachedPackIndex } = await import("../module/apps/browser.mjs");
    const calls = [];
    const pack = {
      collection: "spycraft2.gear",
      revision: 1,
      index: { size: 1 },
      async getIndex({ fields }) {
        calls.push([...fields]);
        const withDesc = fields.includes("system.description");
        return [
          {
            uuid: "Compendium.spycraft2.gear.Item.1",
            name: "Grapple Launcher",
            system: withDesc ? { description: "<p>Fires a magnetic titanium cable.</p>" } : {}
          }
        ];
      }
    };
    const base = await getCachedPackIndex(pack, ["system.caliber"]);
    assert.equal(base[0].system.description, undefined);
    // Second empty-search open hits cache (still 1 call).
    await getCachedPackIndex(pack, ["system.caliber"]);
    assert.equal(calls.length, 1);
    // Active search requests system.description, misses description-less entry, and returns descriptions.
    const searched = await getCachedPackIndex(pack, ["system.caliber", "system.description"]);
    assert.equal(calls.length, 2);
    assert.ok(searched[0].system.description.includes("magnetic titanium cable"));
    // Repeated search hits the description-inclusive cache (still 2 calls).
    await getCachedPackIndex(pack, ["system.caliber", "system.description"]);
    assert.equal(calls.length, 2);
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.Hooks = before.Hooks;
  }
});
