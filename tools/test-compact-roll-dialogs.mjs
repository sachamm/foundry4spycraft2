import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { rollPipeline } from "../module/rolls/index.mjs";
import { skillDialogContext, skillDialogOwnership } from "../module/rolls/dialogs/skill.mjs";
import { spendOrderContent } from "../module/rules/action-dice.mjs";
import { buildDialogPills } from "../module/apps/modifier-pills.mjs";
import { diversionContent } from "../module/apps/diversion.mjs";
import { tauntContent } from "../module/apps/taunt.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const stripTemplates = html => String(html).replace(/<template\b[\s\S]*?<\/template>/g, "");
const liveFieldCount = html => (stripTemplates(html).match(/<(input|select|textarea)\b/g) ?? []).length;

function makeAgent(overrides = {}) {
  const sys = {
    activeFeatNames: [],
    classOptionSelections: [],
    progression: [{ classId: "soldier" }],
    actionDice: { value: 4, die: 4 },
    skillTotals: {
      security: { name: "Security", ability: "int", ranks: 4, totals: [{ ability: "int", total: 6 }] },
      electronics: { name: "Electronics", ability: "int", ranks: 4, totals: [{ ability: "int", total: 6 }] },
      notice: { name: "Notice", ability: "wis", ranks: 4, totals: [{ ability: "wis", total: 5 }] },
      bluff: { name: "Bluff", ability: "cha", ranks: 4, totals: [{ ability: "cha", total: 5 }] },
      athletics: { name: "Athletics", ability: "str", ranks: 4, totals: [{ ability: "str", total: 5 }] },
      search: { name: "Search", ability: "int", ranks: 4, totals: [{ ability: "int", total: 6 }] },
      investigation: { name: "Investigation", ability: "wis", ranks: 4, totals: [{ ability: "wis", total: 5 }] },
      mechanics: { name: "Mechanics", ability: "int", ranks: 4, totals: [{ ability: "int", total: 6 }] },
      survival: { name: "Survival", ability: "wis", ranks: 4, totals: [{ ability: "wis", total: 5 }] },
      sneak: { name: "Sneak", ability: "dex", ranks: 4, totals: [{ ability: "dex", total: 6 }] }
    },
    originEffects: [],
    conditionContext: {},
    ...overrides.system
  };
  return {
    type: "agent",
    uuid: "Actor.typical-agent",
    name: "Typical Agent",
    items: overrides.items ?? [],
    statuses: overrides.statuses ?? new Set(),
    limitedUseStatus: overrides.limitedUseStatus ?? [],
    system: sys,
    actionDiceFundingControl: () => "",
    actionDiceSurchargeControl: () => ""
  };
}

test("W2.4a: typical agent skill dialog renders <= 25 fields and omits unowned specialized sections", () => {
  const priorConfig = globalThis.CONFIG;
  const priorGame = globalThis.game;
  globalThis.CONFIG = { SPYCRAFT: cfg };
  globalThis.game = { user: { isGM: false }, settings: { get: () => false }, messages: [] };
  try {
    const actor = makeAgent();
    for (const key of ["security", "electronics", "notice", "bluff", "search", "investigation"]) {
      const checks = cfg.skills[key]?.checks ?? [];
      const html = rollPipeline.dialog({
        dialog: "skill",
        actor,
        key,
        checks,
        choices: checks.map(c => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join(""),
        abilities: `<option value="${cfg.skills[key].abilities[0]}">${cfg.skills[key].abilities[0].toUpperCase()}</option>`,
        esc: escapeHTML,
        restraintRollSource: { sources: [] }
      });
      const count = liveFieldCount(html);
      assert.ok(count <= 25, `${key} skill dialog has ${count} live fields (expected <= 25)`);
      for (const gated of ["weaponWork", "homeTurf", "trackingSurface", "nest", "cunningPlan", "timingReduction"]) {
        assert.doesNotMatch(html, new RegExp(`name="${gated}"`), `${key} should omit unowned ${gated}`);
      }
      // Underwater is a general circumstance independent of terrain feats and stays available for every skill.
      assert.match(html, /name="underwater"/, `${key} keeps underwater checkbox outside terrain feat gate`);
      assert.doesNotMatch(html, /data-sc2-show-all/, "non-GM player does not see GC Show all options toggle");
    }
  } finally {
    globalThis.CONFIG = priorConfig;
    globalThis.game = priorGame;
  }
});

test("W2.4a: owned specialized sections render in DOM and GC gets Show all options toggle with gated template", () => {
  const priorConfig = globalThis.CONFIG;
  const priorGame = globalThis.game;
  globalThis.CONFIG = { SPYCRAFT: cfg };
  globalThis.game = { user: { isGM: true }, settings: { get: () => false }, messages: [] };
  try {
    const typical = makeAgent();
    const gcHtml = rollPipeline.dialog({
      dialog: "skill",
      actor: typical,
      key: "security",
      checks: cfg.skills.security.checks,
      choices: '<option value="bypass">Bypass</option>',
      abilities: '<option value="int">INT</option>',
      esc: escapeHTML,
      restraintRollSource: { sources: [] }
    });
    assert.ok(liveFieldCount(gcHtml) <= 25, "GC initial live DOM also stays <= 25 fields");
    assert.match(gcHtml, /data-sc2-show-all/, "GC sees Show all options toggle");
    assert.match(gcHtml, /<template data-sc2-gated-options>[\s\S]*name="weaponWork"[\s\S]*<\/template>/);
    // Even when an agent has 4 action dice (so hailMaryUncap is owned), GC's gated template still includes
    // unowned individual limited abilities like Cunning Plan and 10-Second Solution.
    assert.match(gcHtml, /<template data-sc2-gated-options>[\s\S]*name="cunningPlan"[\s\S]*<\/template>/);
    assert.match(gcHtml, /<template data-sc2-gated-options>[\s\S]*name="timingReduction"[\s\S]*<\/template>/);

    // Search and Notice both retain the surprise declaration checkbox.
    for (const surpriseSkill of ["search", "notice"]) {
      const sHtml = rollPipeline.dialog({
        dialog: "skill",
        actor: typical,
        key: surpriseSkill,
        checks: cfg.skills[surpriseSkill].checks,
        choices: '<option value="general">General</option>',
        abilities: '<option value="int">INT</option>',
        esc: escapeHTML,
        restraintRollSource: { sources: [] }
      });
      assert.match(sHtml, /name="surprise"/, `${surpriseSkill} must include surprise checkbox`);
    }

    const specialist = makeAgent({
      system: {
        activeFeatNames: ["Weapon Focus", "Home Turf", "False Start"],
        classOptionSelections: [{ classId: "sniper", name: "Nest" }],
        classLevels: { sniper: 4 },
        skillForteTotals: [{ skill: "mechanics", focus: "Weapons", forte: "Rifles" }]
      },
      limitedUseStatus: [{ id: "cunningPlan", workflow: "cunningPlan", name: "Cunning Plan", remaining: 1 }]
    });
    const ownMech = skillDialogOwnership(specialist, "mechanics", cfg.skills.mechanics.checks);
    assert.equal(ownMech.weaponWork, true);
    assert.equal(ownMech.terrain, true);
    assert.equal(ownMech.timingReduction, true);
    assert.equal(ownMech.timingReductionOptions.has("take10"), true);
    assert.equal(ownMech.forte, true);
    assert.equal(ownMech.limited.cunningPlan, true);
    // Trained focused skills retain hailMaryUntrained for checks lacking a matching focus.
    const ownFocused = skillDialogOwnership(
      makeAgent({
        system: { skillTotals: { science: { name: "Science", ability: "int", ranks: 4, focus: true } } }
      }),
      "science",
      cfg.skills.science?.checks ?? []
    );
    assert.equal(ownFocused.limited.hailMaryUntrained, true);
    // Stuntman I Know What I'm Doing registers workflow: "difficultSkillBonus" with id: "iKnowWhatDoing".
    const ownStuntman = skillDialogOwnership(
      makeAgent({
        limitedUseStatus: [{ id: "iKnowWhatDoing", workflow: "difficultSkillBonus", name: "Bonus DC", remaining: 1 }]
      }),
      "athletics",
      cfg.skills.athletics?.checks ?? []
    );
    assert.equal(ownStuntman.limited.iKnowWhatDoing, true);
    // Attention to Detail grants Cross-Check on secret checks (e.g. Analysis).
    const ownAttention = skillDialogOwnership(
      makeAgent({ system: { activeFeatNames: ["Attention to Detail"] } }),
      "analysis",
      cfg.skills.analysis?.checks ?? []
    );
    assert.equal(ownAttention.crossCheck, true);
    // Sense Motive (transmitting Innuendo) includes Hands-On, and Night Training unlocks Terrain (nightAmbush).
    assert.equal(skillDialogOwnership(typical, "senseMotive", cfg.skills.senseMotive?.checks ?? []).handsOn, true);
    assert.equal(
      skillDialogOwnership(makeAgent({ system: { activeFeatNames: ["Night Training"] } }), "notice", []).terrain,
      true
    );
    const ownSneak = skillDialogOwnership(specialist, "sneak", cfg.skills.sneak.checks);
    assert.equal(ownSneak.nest, true);
    const ctx = skillDialogContext({
      actor: specialist,
      key: "mechanics",
      checks: cfg.skills.mechanics.checks
    });
    assert.equal(ctx.show.weaponWork, true);
    assert.equal(ctx.show.terrain, true);
    assert.equal(ctx.show.limited, true);
  } finally {
    globalThis.CONFIG = priorConfig;
    globalThis.game = priorGame;
  }
});

test("W2.4a: Auto-spend renders 1-line stepper with tooltip and carried-over count, and opposed checks drop <details>", () => {
  const posted = [{ flags: { spycraft2: { actorUuid: "Actor.a", checkKind: "skill", spendUpTo: 2 } } }];
  const [piece] = spendOrderContent(
    { actor: { type: "agent", uuid: "Actor.a", system: { actionDice: { value: 4 } } } },
    posted
  );
  assert.match(piece.html, /data-sc2-auto-spend/);
  assert.match(piece.html, /Auto-spend:/);
  assert.match(piece.html, /name="spendUpTo" min="0" max="4" step="1" value="2"/);
  assert.match(piece.html, /2 carried over/);
  assert.match(piece.html, /data-tooltip="/);

  const priorGame = globalThis.game;
  globalThis.game = { user: { isGM: false }, combat: null, actors: [] };
  try {
    const actor = makeAgent();
    const divHtml = diversionContent("bluff", actor);
    assert.doesNotMatch(divHtml, /<details\b/, "Diversion drops <details> around single required Opponent field");
    assert.match(divHtml, /data-sc2-check-section="diversion"/);
    const tauntHtml = tauntContent("manipulate", actor);
    assert.doesNotMatch(tauntHtml, /<details\b/, "Taunt drops <details> around single required Opponent field");
    assert.match(tauntHtml, /data-sc2-check-section="taunt"/);
  } finally {
    globalThis.game = priorGame;
  }
});

test("W2.4c: Damage dialog merges damageType and damageConversion into damageMode and Save/Damage pills prefill statuses", () => {
  const html = rollPipeline.dialog({
    dialog: "damage",
    actor: makeAgent(),
    item: { system: { damage: "1d6", qualities: "" } },
    attackBonusHits: [],
    sideHits: [],
    targetChoices: { actors: [], selected: "" },
    attackFacts: null
  });
  assert.match(html, /name="damageMode"/);
  assert.doesNotMatch(html, /name="damageType"/);
  assert.doesNotMatch(html, /name="damageConversion"/);

  for (const [mode, expected] of [
    ["lethal", { damageType: "lethal", damageConversion: "none" }],
    ["subdual", { damageType: "subdual", damageConversion: "none" }],
    ["lethalToSubdual", { damageType: "subdual", damageConversion: "lethalToSubdual" }],
    ["subdualToLethal", { damageType: "lethal", damageConversion: "subdualToLethal" }]
  ]) {
    const out = rollPipeline.read({ dialog: "damage", actor: makeAgent(), item: {} }, { damageMode: mode });
    assert.equal(out.damageType, expected.damageType);
    assert.equal(out.damageConversion, expected.damageConversion);
  }

  const savePills = buildDialogPills({
    kind: "save",
    actor: makeAgent({ statuses: new Set(["flatFooted", "baffled", "underwater"]) }),
    braceActive: true
  });
  assert.deepEqual(savePills.map(p => p.id).sort(), ["braced", "flatFooted", "resistingBaffled", "underwater"]);
  // Baffled resistance stays opt-in (active: false) so unrelated saves do not auto-check +8.
  assert.equal(savePills.find(p => p.id === "resistingBaffled")?.active, false);

  const dmgPills = buildDialogPills({
    kind: "damage",
    actor: makeAgent(),
    measured: { flanked: true, targetHelpless: true, targetVulnerable: true },
    braceActive: true
  });
  assert.deepEqual(dmgPills.map(p => p.id).sort(), ["braced", "targetFlanked", "targetHelpless", "targetVulnerable"]);
});
