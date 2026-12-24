import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SPYCRAFT } from "../module/config.mjs";
import {
  GEAR_PICK_KEYS,
  PLAIN_BONUS_TARGETS,
  SKILL_BONUS_KINDS,
  ENGINE_SET_SKILL_KINDS,
  ENGINE_SET_TARGETS,
  bonusTargetChecker,
  bonusTargetNames
} from "./lib/bonus-targets.mjs";

const here = path => fileURLToPath(new URL(path, import.meta.url));
const focusSkills = Object.values(SPYCRAFT.skills)
  .filter(skill => skill.focus)
  .map(skill => skill.key);
const lists = {
  skills: Object.keys(SPYCRAFT.skills),
  focusSkills,
  attributes: Object.keys(SPYCRAFT.abilities),
  proficiencies: Object.keys(SPYCRAFT.proficiencies),
  featTrees: Object.keys(SPYCRAFT.featTrees)
};
const problem = bonusTargetChecker(lists);

/**
 * Every bonus target the rules code reads, taken from its source text: totals read from the tally (`B.get`,
 * `B.entries.get`, `B.sources.get`), historical totals (`.bonus(...)`), the training helpers' `bonus(...)` and
 * direct comparisons with a bonus's target. `${...}` in a template is kept as written.
 */
const engine = (() => {
  const dir = here("../module/rules/");
  const reads = new Set(),
    suffixes = new Set();
  for (const file of readdirSync(dir)) {
    // tables.mjs is data generated from src/data, not code that reads bonuses.
    if (!file.endsWith(".mjs") || file === "tables.mjs") continue;
    const source = readFileSync(join(dir, file), "utf8");
    for (const pattern of [
      /\bB\.(?:get|entries\.get|sources\.get)\(\s*(["'`])(.+?)\1/g,
      /\bbonus\(\s*(["'`])(.+?)\1/g,
      /\b(?:b|bonus)\??\.target\s*===?\s*(["'`])(.+?)\1/g
    ])
      for (const match of source.matchAll(pattern)) reads.add(match[2]);
    for (const match of source.matchAll(/\btarget\.endsWith\(\s*(["'])\.([a-zA-Z]+)\1\s*\)/g)) suffixes.add(match[2]);
  }
  return { reads, suffixes };
})();

/** A real key to stand in for `${...}` in a templated target, by the target's first part. */
const stand = {
  skills: "sneak",
  featSlots: "chance",
  prof: "handgun",
  forte: "handgun",
  focus: "drive",
  focusForte: "drive",
  gear: "R",
  saves: "fort"
};
const filled = target => target.replace(/\$\{[^}]+\}/g, stand[target.split(".")[0]] ?? "noStandIn");

test("the validator accepts every bonus target the engine reads", () => {
  const { reads, suffixes } = engine;
  // The scan must keep finding the engine's reads; if the engine is rewritten, rewrite the scan with it.
  assert.ok(reads.size > 50, `only ${reads.size} reads found in module/rules`);
  for (const target of reads) assert.equal(problem(filled(target)), null, `the engine reads ${target}`);
  for (const kind of suffixes) assert.equal(problem(`skills.sneak.${kind}`), null, `the engine reads .${kind}`);
});

test("the validator accepts no plain target or skill bonus kind that the engine does not read", () => {
  const { reads, suffixes } = engine;
  for (const target of PLAIN_BONUS_TARGETS) assert.ok(reads.has(target), `nothing reads ${target}`);
  const kinds = new Set(suffixes);
  for (const target of reads) {
    const kind = target.match(/^skills\.\$\{[^}]+\}\.([a-zA-Z]+)$/)?.[1];
    if (kind) kinds.add(kind);
  }
  assert.deepEqual([...SKILL_BONUS_KINDS].sort(), [...kinds].sort());
  for (const pick of GEAR_PICK_KEYS) assert.ok(Object.hasOwn(SPYCRAFT.gearPicks, pick), `gear pick ${pick}`);
});

test("every target the item sheet offers is one the engine reads", () => {
  for (const target of Object.keys(SPYCRAFT.bonusTargets)) assert.equal(problem(target), null, target);
  assert.ok(!Object.hasOwn(SPYCRAFT.bonusTargets, "stressDamage"), "nothing reads stressDamage");
});

test("every target the engine reads has a label on the item sheet, apart from those the engine sets itself", () => {
  for (const target of ENGINE_SET_TARGETS) assert.ok(PLAIN_BONUS_TARGETS.includes(target), `stale ${target}`);
  for (const kind of ENGINE_SET_SKILL_KINDS) assert.ok(SKILL_BONUS_KINDS.includes(kind), `stale ${kind}`);
  const engineSet = new Set(ENGINE_SET_TARGETS),
    names = bonusTargetNames(lists);
  for (const name of names) assert.equal(problem(name), null, name);
  const offered = names.filter(
    name =>
      !engineSet.has(name) &&
      !ENGINE_SET_SKILL_KINDS.some(kind => name.startsWith("skills.") && name.endsWith(`.${kind}`))
  );
  assert.deepEqual(Object.keys(SPYCRAFT.bonusTargets).sort(), offered.sort());
  for (const [target, label] of Object.entries(SPYCRAFT.bonusTargets))
    assert.ok(typeof label === "string" && label.trim() && label !== target, `${target} has no label`);
});

test("targets the label list used to lack are accepted", () => {
  for (const target of [
    "appearance",
    "unarmedAttack",
    "unarmedExtraDice",
    "unarmedDamage",
    "unarmedDie",
    "unarmedBaseThreat",
    "focusForte.profession",
    "focusForte.drive",
    "forte.handgun",
    "gear.W",
    "skills.sneak.errorFloor"
  ]) {
    assert.equal(problem(target), null, target);
    assert.ok(Object.hasOwn(SPYCRAFT.bonusTargets, target), `${target} has no label`);
  }
});

test("a misspelled target is refused, with the part that is wrong", () => {
  const refused = {
    interestsZz: /interestsZz/,
    Interests: /Interests/,
    "skills.zzTypo.threat": /skill zzTypo/,
    "skills.sneak.zzTypo": /zzTypo/,
    "skills.sneak": /skills\.<skill>\.<kind>/,
    "skills.sneak.misc.extra": /skills\.<skill>\.<kind>/,
    "focus.zzTypo": /zzTypo/,
    "focus.sneak": /sneak/,
    "focusForte.generic": /generic/,
    "prof.zzTypo": /zzTypo/,
    "forte.generic": /generic/,
    "featSlots.zzTypo": /zzTypo/,
    "abilities.luck": /luck/,
    "abilities.str.extra": /two parts/,
    "saves.zzTypo": /zzTypo/,
    "baseSave.reflex": /reflex/,
    "actionDice.size": /size/,
    "gear.X": /X/,
    "zzGroup.any": /zzGroup/,
    "defense.total": /defense/,
    "interests ": /interests /,
    "": /no target/
  };
  for (const [target, reason] of Object.entries(refused)) assert.match(problem(target) ?? "accepted", reason, target);
  for (const target of [undefined, null, 7, {}]) assert.match(problem(target), /no target/);
});

test("npm run validate fails on a misspelled bonus target and names it", () => {
  const scratch = mkdtempSync(join(tmpdir(), "spycraft-validate-"));
  const validate = () =>
    spawnSync(process.execPath, [here("./validate-data.mjs"), scratch], { encoding: "utf8", timeout: 60_000 });
  try {
    cpSync(here("../src/data/"), scratch, { recursive: true });
    const clean = validate();
    assert.equal(clean.status, 0, clean.stderr);

    // The three mutations of issue #665, and one in each place bonuses sit below the top level of a record.
    const origin = (name, target) => data => ({
      owner: name,
      bonus: [...data.talents, ...data.specialties].find(o => o.name === name).bonuses.find(b => b.target === target)
    });
    const classOption = data => {
      const cls = data.find(c => c.choiceLists?.some(list => list.options.some(o => o.bonuses?.length))),
        list = cls.choiceLists.find(l => l.options.some(o => o.bonuses?.length)),
        option = list.options.find(o => o.bonuses?.length);
      return { owner: `${cls.name}: ${list.name}: ${option.name}`, bonus: option.bonuses[0] };
    };
    const subjectQuality = data => {
      const quality = data.tables.testSubjectQualities.hulking;
      return { owner: `core: ${quality.label}`, bonus: quality.bonuses[0] };
    };
    const mutations = [
      ["origins", origin("Adaptable", "interests"), "interestsZz"],
      ["origins", origin("Caustic", "skills.manipulate.threat"), "skills.zzTypo.threat"],
      ["origins", origin("Disciplined", "focus.generic"), "focus.zzTypo"],
      ["classes", classOption, "contactsZz"],
      ["core", subjectQuality, "largeSizeZz"]
    ];
    for (const [file, pick, typo] of mutations) {
      const path = join(scratch, `${file}.json`),
        original = readFileSync(path, "utf8"),
        data = JSON.parse(original),
        { owner, bonus } = pick(data);
      bonus.target = typo;
      writeFileSync(path, JSON.stringify(data));
      const result = validate();
      writeFileSync(path, original);
      assert.notEqual(result.status, 0, `${typo} passed validation`);
      assert.ok(
        result.stderr.includes(`${owner}: unknown bonus target ${typo} (`),
        `${owner}, ${typo}: ${result.stderr.split("\n").find(line => line.includes("Error")) ?? result.stderr}`
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
