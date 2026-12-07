import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { focusName, normalizedFocusImport, normalizedFocusUpdate } from "../module/rules/focus-names.mjs";
import { focusTotals, temporaryFocusPlan } from "../module/rules/training.mjs";
import { focusGroupRows } from "../module/sheets/focus-rows.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";

const north = "Northern America (including Greenland)";
const saved = () => ({
  type: "agent",
  system: {
    focuses: {
      cultures: ["Northern America (incl. Greenland)", north, " Western Europe ", "WESTERN EUROPE", "Unlisted region"],
      drive: ["Personal Ground", "personal ground vehicles"],
      science: ["Super-science", " SUPER-SCIENCE "],
      profession: ["Custom Trade", "custom trade"]
    },
    skillFortes: [{ skill: "cultures", focus: "Northern American (inc Greenland)", forte: "Greenland" }]
  },
  items: [
    { type: "class", system: { keySkill: "cultures", keyFocus: "Northern America (incl. Greenland)" } },
    { type: "feat", system: { focusChoices: [{ kind: "focus", skill: "drive", focus: "Rotary-wing Aircraft" }] } }
  ]
});

test("imports canonicalize all focus groups and references, deduplicate picks and preserve unknown data", () => {
  const source = saved(),
    before = structuredClone(source),
    first = normalizedFocusImport(source, cfg);
  assert.deepEqual(source, before);
  assert.deepEqual(first.system.focuses, {
    cultures: [north, "Western Europe", "Unlisted region"],
    drive: ["Personal Ground Vehicles"],
    science: ["Super-Science"],
    profession: ["Custom Trade"]
  });
  assert.equal(first.system.skillFortes[0].focus, north);
  assert.equal(first.items[0].system.keyFocus, north);
  assert.equal(first.items[1].system.focusChoices[0].focus, "Rotary-Wing Aircraft");
  assert.deepEqual(normalizedFocusImport(JSON.parse(JSON.stringify(first)), cfg), first);
  assert.equal(normalizedFocusImport(source, cfg, "npc"), source);
});

test("legacy derivation, Training checkboxes and pick totals agree; an unknown focus waits visibly for review", () => {
  const system = { ...saved().system, skillFortes: [] };
  const derived = focusTotals(system, [], cfg, target => (target === "focus.cultures" ? 1 : 0), {
    level: 1,
    startingIntelligence: 0
  });
  assert.deepEqual(derived.totals.cultures, [north, "Western Europe"]);
  assert.equal(derived.picks.cultures.used, 2);
  assert.equal(derived.picks.cultures.available, 2);
  assert.equal(derived.picks.generic.used, 0, "unknown data does not consume flexible picks");
  assert.deepEqual(derived.review.cultures, ["Unlisted region"]);
  assert.ok(
    derived.warnings.some(text => text.includes("Unlisted region") && text.includes("no benefit or pick cost"))
  );
  const row = focusGroupRows(
    { ...system, focusTotals: derived.totals, focusPicks: derived.picks, focusReview: derived.review },
    cfg
  )[0];
  assert.deepEqual(
    row.options.filter(o => o.checked).map(o => o.name),
    [north, "Western Europe"]
  );
  assert.deepEqual(
    row.review.map(o => o.name),
    ["Unlisted region"]
  );
  assert.match(row.review[0].removeLabel, /Unlisted region/);
  assert.ok(system.focuses.cultures.includes("Northern America (incl. Greenland)"), "derivation preserves source data");
});

test("partial updates normalize checked selections without replacing other focus groups", () => {
  const flat = { "system.focuses.cultures": ["Northern America (incl. Greenland)", north, "Unlisted region"] };
  normalizedFocusUpdate(flat, cfg);
  assert.deepEqual(flat, { "system.focuses.cultures": [north, "Unlisted region"] });
  const nested = { system: { focuses: { science: ["super-science", "Super-Science"] }, skills: { science: 4 } } };
  normalizedFocusUpdate(nested, cfg);
  assert.deepEqual(nested, { system: { focuses: { science: ["Super-Science"] }, skills: { science: 4 } } });
  assert.equal(focusName("science", "North Africa", cfg), "North Africa", "an alias cannot cross focus groups");
  assert.equal(
    focusName("profession", "North Africa", cfg),
    "North Africa",
    "custom Profession names remain free text"
  );
});

test("skill effects and fortes accept the same imported or remembered focus spelling", () => {
  const skill = { focus: true, ranks: 8, totals: [{ ability: "int", total: 12 }], threat: 20, cap: 40 };
  const system = {
    skillTotals: { cultures: skill },
    focusTotals: { cultures: [north] },
    skillForteTotals: [{ skill: "cultures", focus: north, forte: "Greenland" }]
  };
  const check = cfg.skills.cultures.checks[0];
  const actual = resolveSkillCheck(system, "cultures", check, {
    gearStatus: "available",
    focus: "Northern America (incl. Greenland)",
    forte: true
  });
  assert.equal(actual.total, 13);
  const missing = resolveSkillCheck(system, "cultures", check, {
    gearStatus: "available",
    focus: "Unlisted region",
    forte: true
  });
  assert.equal(missing.total, 8);
});

test("temporary source-scoped focus choices use the same canonical spellings", () => {
  const feat = { id: "study", name: "Depth of Study", type: "feat", system: { featKind: "temporary" } };
  const result = temporaryFocusPlan(
    { featStatus: { study: { ok: true } }, focusTotals: {}, skillFortes: [] },
    feat,
    [
      { kind: "focus", skill: "cultures", focus: "Northern America (incl. Greenland)" },
      { kind: "focus", skill: "science", focus: "super-science" }
    ],
    cfg
  );
  assert.deepEqual(
    result.map(row => row.focus),
    [north, "Super-Science"]
  );
});
