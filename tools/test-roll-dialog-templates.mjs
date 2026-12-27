// Roll dialogs drawn from .hbs templates (#248): the dialog's own fields come from its template, and rule modules'
// pieces land in the template's slots by position.
import test from "node:test";
import assert from "node:assert/strict";
import { RollPipeline } from "../module/rules/roll-pipeline.mjs";
import { rollPipeline } from "../module/rolls/index.mjs";
import { ROLL_DIALOG_TEMPLATES, renderRollDialog, setRollDialogTemplate } from "../module/rolls/dialog-templates.mjs";
import { installRollDialogTemplates } from "./lib/roll-dialog-templates.mjs";
import { actorPrompt } from "../module/documents/actor/prompts.mjs";
import "../module/apps/actor-prompts/attack-rolls.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const names = html => [...html.matchAll(/name="([^"]+)"/g)].map(m => m[1]);

test("the save dialog draws every one of its own fields from the template", () => {
  const actor = {
    system: {
      conditionContext: { baffled: true },
      mentalLeapState: { fatigueSaveBonus: 2 },
      activeFeatNames: [],
      defense: {}
    }
  };
  const feats = new Set(["Swamp Training", "Disease Basics", "Firefighter Training"]);
  const ref = rollPipeline.dialog({ dialog: "save", actor, feats, key: "ref", stillStandingContent: "<p>SS</p>" });
  assert.match(ref, /^<div class="spycraft2-roll-options">/);
  for (const name of [
    "situationalModifier",
    "resistingBaffled",
    "fatigueCondition",
    "reflexReducesDamage",
    "flatFooted",
    "braced",
    "underwater",
    "poison",
    "disease",
    "avoidCatchingFire"
  ])
    assert.ok(names(ref).includes(name), name);
  assert.ok(!names(ref).includes("smokeInhalation"));
  assert.ok(ref.indexOf("<p>SS</p>") > ref.indexOf("situationalModifier"));
  const fort = rollPipeline.dialog({ dialog: "save", actor: { system: {} }, feats, key: "fort" });
  assert.ok(names(fort).includes("smokeInhalation"));
  for (const name of ["reflexReducesDamage", "flatFooted", "braced", "resistingBaffled", "fatigueCondition"])
    assert.ok(!names(fort).includes(name), name);
  const fixed = rollPipeline.dialog({
    dialog: "save",
    actor: { system: {} },
    key: "ref",
    options: { reflexReducesDamage: true }
  });
  assert.match(fixed, /name="reflexReducesDamage" checked disabled/);
});

test("a rule's piece lands in the template slot that holds its position", () => {
  const pipeline = new RollPipeline();
  pipeline.register({
    id: "layout",
    dialogs: ["save"],
    layout: (ctx, pieces) => renderRollDialog("save", { reflex: true }, pieces)
  });
  pipeline.register({
    id: "pieces",
    dialogs: ["save"],
    dialog: () => [
      { at: 135, html: "<i>last</i>" },
      { at: 1_000_000, html: "<i>after</i>" },
      { at: 50, html: "<i>cover</i>" },
      { at: 5, html: "<i>first</i>" }
    ]
  });
  const html = pipeline.dialog({ dialog: "save" });
  const at = text => html.indexOf(text);
  assert.ok(at("<i>first</i>") < at("situationalModifier"));
  assert.ok(at("situationalModifier") < at("<i>cover</i>"));
  assert.ok(at("<i>cover</i>") < at("reflexReducesDamage"));
  assert.ok(at("underwater") < at("<i>last</i>"));
  assert.ok(at("<i>last</i>") < at("</div>"));
  assert.ok(at("</div>") < at("<i>after</i>"), "the feat reminders' position follows the form, as before");
  pipeline.register({ id: "second", dialogs: ["save"], layout: () => "" });
  assert.throws(() => pipeline.dialog({ dialog: "save" }), /more than one layout/);
});

test("the Knowledge dialog lists skills, Bright Idea sources and its fields, with All or Nothing after the form", () => {
  const prior = globalThis.CONFIG;
  globalThis.CONFIG = { SPYCRAFT: { skills: { science: { name: "Science <x>" }, sneak: { name: "Sneak" } } } };
  try {
    const actor = {
      system: { activeFeatNames: ["Card Shark", "Photographic Memory"] },
      limitedUseStatus: [
        { id: "a1", name: "Bright Idea", remaining: 2, workflow: "brightIdea" },
        { id: "b1", name: "Other", remaining: 1, workflow: "other" },
        { id: "c1", name: "Breakthrough", remaining: 1, workflow: "breakthrough" },
        { id: "d1", name: "Cunning Plan", remaining: 1, workflow: "cunningPlan" },
        { id: "e1", name: "10-Second Solution", remaining: 1, workflow: "tenSecondSolution" }
      ]
    };
    const html = rollPipeline.dialog({ dialog: "knowledge", actor, esc: escapeHTML });
    for (const name of ["topic", "skill", "gamblingKnowledge", "focus", "method", "breakthroughAbility", "cunningPlan"])
      assert.ok(names(html).includes(name), name);
    assert.match(html, /<option value="science">Science &lt;x&gt;<\/option>/);
    assert.match(html, /<option value="a1">Bright Idea: 2 remaining<\/option>/);
    assert.doesNotMatch(html, /value="b1"/);
    assert.match(html, /<option value="cha">CHA<\/option>/);
    const plain = rollPipeline.dialog({
      dialog: "knowledge",
      actor: { system: {}, limitedUseStatus: [] },
      esc: escapeHTML
    });
    assert.ok(!names(plain).includes("gamblingKnowledge"));
    // A character without the feat or the class abilities is asked only what any Knowledge check needs.
    assert.deepEqual(
      names(plain).filter(name => name !== "allOrNothing"),
      ["topic", "underwater", "skill", "focus", "modifier"]
    );
    assert.doesNotMatch(plain, /<details/);
    // Each ability shows by itself: Bright Idea alone brings its two fields and nothing of the others.
    const bright = rollPipeline.dialog({
      dialog: "knowledge",
      actor: {
        system: {},
        limitedUseStatus: [{ id: "a1", name: "Bright Idea", remaining: 1, workflow: "brightIdea" }]
      },
      esc: escapeHTML
    });
    assert.deepEqual(
      names(bright).filter(name => name !== "allOrNothing"),
      ["topic", "underwater", "skill", "focus", "modifier", "brightIdeaSource", "brightIdea"]
    );
    assert.match(bright, /<details>\s*<summary>Class abilities<\/summary>/);
    // The abilities the first character has sit in that one closed group; the feat's fields stay above it.
    const group = html.slice(html.indexOf("<details>"), html.indexOf("</details>"));
    for (const name of ["breakthrough", "brightIdea", "tenSecondSolution", "standaloneCheckConfirmed", "cunningPlan"])
      assert.ok(names(group).includes(name), name);
    for (const name of ["method", "active", "safeToTake"]) {
      assert.ok(names(html).includes(name), name);
      assert.ok(!names(group).includes(name), name);
    }
  } finally {
    globalThis.CONFIG = prior;
  }
});

test("the damage dialog preselects the target, the single Side Stance hit and the attack's facts", () => {
  const hit = {
    message: { uuid: "M.side", flags: { spycraft2: { rollCombat: { round: 3 } } } },
    proof: { targetUuid: "A.t" }
  };
  const html = rollPipeline.dialog({
    dialog: "damage",
    actor: { system: {}, items: [] },
    attackBonusHits: [],
    sideHits: [hit],
    targetChoices: {
      actors: [
        { uuid: "A.t", name: "Thug <1>" },
        { uuid: "A.u", name: "Other" }
      ]
    },
    attackFacts: { targetFlanked: true, distanceFeet: 30, braced: false }
  });
  assert.match(html, /<option value="A.t" selected>Thug &lt;1&gt;<\/option>/);
  assert.match(html, /<option value="M.side" selected>Round 3 — Thug &lt;1&gt;<\/option>/);
  assert.match(html, /name="includeSneakAttack" checked/);
  assert.match(html, /name="successfulStandardAttack" checked/);
  assert.match(html, /name="targetFlanked" checked/);
  assert.match(html, /name="distanceFeet" min="0" step="any" value="30"/);
  assert.match(html, /name="braced" \/>/);
  assert.ok(!names(html).includes("attackDamageSourceUuid"));
});

test("each follow-up dialog draws only its own fields from the shared template", () => {
  const launcher = rollPipeline.dialog({
    dialog: "launcherDamage",
    actor: { system: {} },
    item: { system: { mountRequirement: "tripodOrVehicle" } }
  });
  assert.deepEqual(names(launcher), ["usingIntegralTripod", "vehicleMounted", "indirectFire"]);
  const cqb = rollPipeline.dialog({
    dialog: "cqbDamageDistance",
    actor: { system: {} },
    options: { knownDistanceFeet: 12, knownDistanceFromMap: true }
  });
  assert.match(cqb, /name="distanceFeet" type="number" min="0" step="any" required autofocus value="12"/);
  assert.match(cqb, /Measured from your current token/);
  const blank = rollPipeline.dialog({ dialog: "cqbDamageDistance", actor: { system: {} }, options: {} });
  assert.match(blank, /value=""/);
  assert.doesNotMatch(blank, /class="hint"/);
  const killer = rollPipeline.dialog({ dialog: "killerInstinct", actor: { system: { cqbRange: 40 } } });
  assert.equal(
    killer,
    '<label><input type="checkbox" name="withinCQB" /> The target is beyond Reach and within CQB range (40 ft.)</label>'
  );
  assert.deepEqual(names(rollPipeline.dialog({ dialog: "mortarDamage", actor: { system: {} } })), [
    "mortarSpaceConfirmed"
  ]);
});

test("the attack and ranged attack dialogs keep their fields, limited-use boxes and contributor order", () => {
  const actor = {
    system: { activeFeatNames: ["Night Training"] },
    items: [],
    limitedUseStatus: [{ id: "cunningPlan", remaining: 0 }]
  };
  const ranged = rollPipeline.dialog({
    dialog: "rangedAttack",
    actor,
    item: { system: { weaponCategory: "mortar" } },
    options: {},
    preview: { range: 30, firearm: true, modes: ["single", "burst"], fireMode: "burst" }
  });
  assert.match(ranged, /<p>Range increment 30 ft\./);
  assert.match(ranged, /name="cunningPlan" disabled aria-description="No uses remain in the current period."/);
  assert.match(ranged, /<option value="burst" selected>/);
  for (const name of ["targetCharacter", "mortarSpaceConfirmed", "braced", "fireMode", "obscurantDensity"])
    assert.ok(names(ranged).includes(name), name);
  assert.ok(ranged.indexOf('name="ambientLight"') < ranged.indexOf('name="blinded"'));
  const attack = rollPipeline.dialog({
    dialog: "attack",
    actor: { system: {}, items: [] },
    item: { system: {} },
    needsCQB: true,
    options: { distanceFeet: 10, situationalModifier: 2 }
  });
  assert.match(attack, /name="distanceFeet" type="number" min="0" step="any" required value="10"/);
  assert.match(attack, /name="situationalModifier" type="number" step="1" value="2"/);
  assert.ok(names(attack).includes("targetOpponentConfirmed"));
});

test("the skill dialog draws its sections up to the gear from the template, with rule pieces inside them", () => {
  globalThis.CONFIG = {
    SPYCRAFT: {
      skills: { sneak: { name: "Sneak <s>" } },
      proficiencies: { unarmed: "Unarmed", rifle: { label: "Rifle" } }
    }
  };
  const actor = {
    system: {
      activeFeatNames: [],
      analysisTasks: { t1: { title: "Case", completed: 1, requiredChallenges: 3, status: "active", pressured: true } }
    },
    items: [{ id: "w1", type: "weapon", name: "Gun", system: { quantity: 1 } }],
    limitedUseStatus: [],
    actionDiceFundingControl: () => "",
    actionDiceSurchargeControl: () => ""
  };
  const pipeline = new RollPipeline();
  pipeline.register({
    id: "skillLayout",
    dialogs: ["skill"],
    layout: (ctx, pieces) => renderRollDialog("skill", ctx, pieces)
  });
  pipeline.register({
    id: "pieces",
    dialogs: ["skill"],
    dialog: () => [
      { at: 455, html: "<i>synergy</i>" },
      { at: 600, html: "<i>later</i>" }
    ]
  });
  const html = pipeline.dialog({
    dialog: "skill",
    actor,
    key: "resolve",
    choices: "<option>c</option>",
    analysisTasks: { list: [{ id: "t1", title: "Case", completed: 1, required: 3 }] },
    taskPressure: true,
    skills: [{ key: "sneak", name: "Sneak <s>" }],
    weapons: [{ id: "w1", name: "Gun" }],
    proficiencies: [{ key: "rifle", label: "Rifle" }],
    gear: [],
    show: { weaponWork: true, gear: true }
  });
  assert.match(html, /^<div class="spycraft2-roll-options">/);
  for (const name of [
    "check",
    "ability",
    "analysisTaskId",
    "taskChallengeDC",
    "synergySkill",
    "weaponWorkItemId",
    "gearItem"
  ])
    assert.ok(names(html).includes(name), name);
  assert.match(html, /Sneak &lt;s&gt;/);
  const synergy = html.indexOf("<i>synergy</i>");
  assert.ok(synergy > html.indexOf('name="gcApprovedSynergy"') && synergy < html.indexOf('name="weaponWork"'));
  assert.ok(html.indexOf("<i>later</i>") > html.indexOf('name="gearItem"'));
});

test("the real skill dialog closes its wrapper after the secret box and keeps the NPC disposition out of the density list", () => {
  globalThis.CONFIG = {
    SPYCRAFT: {
      skills: {
        notice: { name: "Notice" },
        investigation: { name: "Investigation" },
        sneak: { name: "Sneak" },
        streetwise: { name: "Streetwise" },
        survival: { name: "Survival" }
      },
      proficiencies: {}
    }
  };
  const actor = {
    system: { activeFeatNames: [] },
    items: [],
    limitedUseStatus: [],
    actionDiceFundingControl: () => "",
    actionDiceSurchargeControl: () => ""
  };
  const html = rollPipeline.dialog({
    dialog: "skill",
    actor,
    key: "bluff",
    esc: escapeHTML,
    restraintRollSource: { sources: [] }
  });
  assert.match(html, /^<div class="spycraft2-roll-options">/);
  assert.ok(html.indexOf('name="gearItem"') < html.indexOf('name="method"'));
  assert.match(html, /name="secret" \/>[^<]*<\/label>\s*<\/div>/);
  assert.ok(names(html).includes("targetDisposition"));
  const density = html.slice(html.indexOf('name="obscurantDensity"'));
  assert.ok(!density.slice(0, density.indexOf("</select>")).includes("<label"));
});

test("loadRollDialogTemplates fetches each unique template file once even under concurrent callers", async () => {
  const fresh = await import(`../module/rolls/dialog-templates.mjs?dedupe=${Date.now()}`);
  const priorFoundry = globalThis.foundry;
  const fetched = [];
  globalThis.foundry = {
    applications: {
      handlebars: {
        getTemplate: async path => {
          fetched.push(path);
          return () => `<p>${path}</p>`;
        }
      }
    }
  };
  try {
    await Promise.all([fresh.loadRollDialogTemplates(), fresh.loadRollDialogTemplates()]);
    const uniqueCount = new Set(Object.values(ROLL_DIALOG_TEMPLATES)).size;
    assert.equal(fetched.length, uniqueCount);
    assert.equal(fetched.length < Object.keys(ROLL_DIALOG_TEMPLATES).length, true);
    await fresh.loadRollDialogTemplates();
    assert.equal(fetched.length, uniqueCount);
    assert.match(fresh.renderRollDialog("mortarDamage", {}), /follow-up-options\.hbs/);
  } finally {
    globalThis.foundry = priorFoundry;
  }
});

test("one failed roll dialog template does not block unrelated dialogs and retries without refetching cached ones", async () => {
  const fresh = await import(`../module/rolls/dialog-templates.mjs?partial=${Date.now()}`);
  const priorFoundry = globalThis.foundry;
  const counts = new Map();
  let failFollowUp = true;
  const followUpPath = ROLL_DIALOG_TEMPLATES.mortarDamage;
  globalThis.foundry = {
    applications: {
      handlebars: {
        getTemplate: async path => {
          counts.set(path, (counts.get(path) ?? 0) + 1);
          if (path === followUpPath && failFollowUp) throw new Error("temporary failure");
          return () => `<p>${path}</p>`;
        }
      }
    }
  };
  try {
    await assert.rejects(() => fresh.loadRollDialogTemplates(), /temporary failure/);
    await fresh.loadRollDialogTemplate("save");
    assert.match(fresh.renderRollDialog("save", {}), /save-options\.hbs/);
    assert.equal(counts.get(ROLL_DIALOG_TEMPLATES.save), 1);
    await assert.rejects(() => fresh.loadRollDialogTemplate("mortarDamage"), /temporary failure/);
    assert.equal(counts.get(ROLL_DIALOG_TEMPLATES.save), 1, "cached template was not refetched");
    failFollowUp = false;
    await fresh.loadRollDialogTemplate("mortarDamage");
    assert.match(fresh.renderRollDialog("mortarDamage", {}), /follow-up-options\.hbs/);
    assert.equal(counts.get(followUpPath), 3, "only the failed template was retried");
    assert.equal(counts.get(ROLL_DIALOG_TEMPLATES.save), 1, "unrelated cached template stayed cached");
  } finally {
    globalThis.foundry = priorFoundry;
  }
});

test("attack-rolls.rollAttack loads both attack and rangedAttack templates for ranged weapons before rendering", async () => {
  const priorFoundry = globalThis.foundry;
  const fetched = [];
  let dialogContent = "";
  setRollDialogTemplate("attack", null);
  setRollDialogTemplate("rangedAttack", null);
  globalThis.foundry = {
    utils: { escapeHTML },
    applications: {
      api: {
        DialogV2: {
          input: async ({ content }) => {
            dialogContent = content;
            return null;
          }
        }
      },
      handlebars: {
        getTemplate: async path => {
          fetched.push(path);
          return ctx =>
            path.includes("ranged-attack")
              ? `<label>Light <input name="light" /></label>`
              : `<div class="attack">${ctx.measuredShot ?? ""}</div>`;
        }
      }
    }
  };
  const actor = {
    name: "Agent",
    type: "agent",
    system: {},
    items: [],
    weaponAttack: () => ({}),
    getFlag: () => undefined
  };
  try {
    await actorPrompt("attack-rolls.rollAttack", actor, {
      item: { id: "w1", name: "Pistol", system: { range: 20 } },
      needsCQB: false,
      options: {},
      reachChecked: false,
      beyond: ""
    });
    assert.ok(fetched.includes(ROLL_DIALOG_TEMPLATES.attack), "loaded attack template");
    assert.ok(fetched.includes(ROLL_DIALOG_TEMPLATES.rangedAttack), "loaded rangedAttack template");
    assert.match(dialogContent, /sc2-measured-shot/, "rendered measured shot fields using rangedAttack template");
  } finally {
    globalThis.foundry = priorFoundry;
    installRollDialogTemplates();
  }
});
