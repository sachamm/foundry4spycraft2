/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Golden output for computeAgent: every derived property of the sample agents, at level 1 and advanced to levels
 * 5, 10 and 20 in their class, is fingerprinted and compared with tools/golden/engine.json. A refactor of
 * the engine must leave every fingerprint alone. After an intended rules change, review the properties the failure
 * names and rewrite the file with `UPDATE_GOLDEN=1 node --test tools/test-engine-golden.mjs`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildPacks } from "./lib/pack-docs.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT } from "../module/config.mjs";

const FILE = new URL("./golden/engine.json", import.meta.url);

/** JSON with sorted keys; sets, maps and functions are written so that a change in them shows. */
const plain = value => {
  if (value instanceof Set) return { $set: [...value].map(plain) };
  if (value instanceof Map) return { $map: [...value].map(([k, v]) => [plain(k), plain(v)]) };
  if (typeof value === "function") return "$function";
  if (value === undefined) return "$undefined";
  if (typeof value === "number" && !Number.isFinite(value)) return `$${value}`;
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, plain(value[key])])
    );
  return value;
};
const print = value =>
  createHash("sha256")
    .update(JSON.stringify(plain(value)))
    .digest("hex")
    .slice(0, 16);

const pack = buildPacks().packs["sample-agents"];
const derive = (doc, level) => {
  const system = structuredClone(doc.system);
  // Later levels repeat the first: skill points, feats and choices are left unspent, which is what the to-do
  // list, the warnings and the budgets are for.
  while (system.progression.length < level) system.progression.push(structuredClone(system.progression[0]));
  return computeAgent(
    system,
    doc.embedded.items.map(item => ({ ...structuredClone(item), id: item._id })),
    SPYCRAFT
  );
};

const derived = {};
for (const doc of pack.docs) for (const level of [1, 5, 10, 20]) derived[`${doc.name} L${level}`] = derive(doc, level);
// One column per derived property, eight characters per fingerprint, so the file stays small.
const properties = [...new Set(Object.values(derived).flatMap(Object.keys))].sort();
const WIDTH = 8;
const row = system =>
  properties.map(key => (key in system ? print(system[key]).slice(0, WIDTH) : "-".repeat(WIDTH))).join("");
const actual = { properties, agents: Object.fromEntries(Object.entries(derived).map(([name, s]) => [name, row(s)])) };

test("computeAgent derives the same value for every property of every sample agent", () => {
  if (process.env.UPDATE_GOLDEN) {
    writeFileSync(FILE, `${JSON.stringify(actual, null, 1)}\n`);
    return;
  }
  assert.ok(existsSync(FILE), "tools/golden/engine.json is missing");
  const expected = JSON.parse(readFileSync(FILE, "utf8"));
  assert.deepEqual(actual.properties, expected.properties, "the set of derived properties changed");
  assert.deepEqual(Object.keys(actual.agents), Object.keys(expected.agents));
  for (const [agent, prints] of Object.entries(expected.agents)) {
    const changed = properties.filter(
      (key, i) => prints.slice(i * WIDTH, (i + 1) * WIDTH) !== actual.agents[agent].slice(i * WIDTH, (i + 1) * WIDTH)
    );
    assert.deepEqual(changed, [], `${agent}: derived properties changed`);
  }
});

test("the same input derives the same output twice", () => {
  const doc = pack.docs[0];
  assert.equal(print(derive(doc, 10)), print(derive(doc, 10)));
});

test("Pass-0 feat seeding never allows featTree self-qualification or temporary choice benefits to qualify permanent feats", () => {
  const built = buildPacks();
  const findItem = (packName, name) => {
    const doc = built.packs[packName].docs.find(d => d.name === name);
    assert.ok(doc, `missing ${packName} item ${name}`);
    return { ...structuredClone(doc), id: doc._id };
  };
  // P2-1a: Level-4 Scientist owning Daredevil (unmet prereqs) + Driving Instincts (requires 1 Chase feat).
  const scientist = findItem("classes", "Scientist");
  const daredevil = findItem("feats", "Daredevil");
  const drivingInstincts = findItem("feats", "Driving Instincts");
  const baseSystem = structuredClone(pack.docs[0].system);
  baseSystem.progression = Array.from({ length: 4 }, () => ({
    classId: scientist.system.identifier,
    skills: {},
    choices: {}
  }));
  baseSystem.abilities = {
    str: { base: 10 },
    dex: { base: 10 },
    con: { base: 10 },
    int: { base: 12 },
    wis: { base: 10 },
    cha: { base: 10 }
  };
  const chaseSys = computeAgent(structuredClone(baseSystem), [scientist, daredevil, drivingInstincts], SPYCRAFT);
  assert.equal(chaseSys.featStatus[daredevil.id]?.ok, false, "Daredevil prerequisites are unmet");
  assert.equal(chaseSys.featStatus[drivingInstincts.id]?.ok, false, "Driving Instincts must not self-qualify");

  // P2-1b: Temporary Baby It (Chase tree) must not cause permanent Driving Instincts to qualify.
  const babyIt = findItem("feats", "Baby It");
  babyIt.system.featKind = "temporary";
  const tempChaseSys = computeAgent(structuredClone(baseSystem), [scientist, babyIt, drivingInstincts], SPYCRAFT);
  assert.equal(
    tempChaseSys.featStatus[drivingInstincts.id]?.ok,
    false,
    "temporary Chase feat must not qualify permanent Driving Instincts"
  );

  // P2-2: Temporary blunt Weapon Focus freeing a paid blunt forte pick must not allow permanent Revolver Basics
  // (requiring handgun proficiency, which is an unpaid 7th pick) to qualify via the freed pick.
  const soldier = findItem("classes", "Soldier");
  const weaponFocus = findItem("feats", "Weapon Focus");
  weaponFocus.system.featKind = "temporary";
  weaponFocus.system.choice = "blunt";
  const revolverBasics = findItem("feats", "Revolver Basics");
  const tempSystem = structuredClone(pack.docs[0].system);
  tempSystem.progression = [{ classId: soldier.system.identifier, skills: {}, choices: {} }];
  tempSystem.proficiencies = {
    unarmed: { proficient: true, forte: false },
    blunt: { proficient: true, forte: true },
    exoticBlunt: { proficient: true, forte: false },
    edged: { proficient: true, forte: false },
    exoticEdged: { proficient: true, forte: false },
    explosives: { proficient: true, forte: false },
    handgun: { proficient: true, forte: false }
  };
  const withTemp = computeAgent(structuredClone(tempSystem), [soldier, weaponFocus, revolverBasics], SPYCRAFT);
  const withoutTemp = computeAgent(structuredClone(tempSystem), [soldier, revolverBasics], SPYCRAFT);
  assert.equal(
    withoutTemp.featStatus[revolverBasics.id]?.ok,
    false,
    "without temp Weapon Focus, Revolver Basics fails"
  );
  assert.equal(
    withTemp.featStatus[revolverBasics.id]?.ok,
    false,
    "temporary Weapon Focus must not qualify permanent Revolver Basics"
  );

  // P2-2b: Temporary custom feat granting forte.blunt directly (no choice) must also not qualify permanent Revolver Basics.
  const tempForteFeat = {
    id: "tempfortefeat001",
    name: "Temporary Blunt Forte",
    type: "feat",
    system: {
      tree: "basic",
      featKind: "temporary",
      bonuses: [{ target: "forte.blunt", value: 1 }]
    }
  };
  const withTempForte = computeAgent(structuredClone(tempSystem), [soldier, tempForteFeat, revolverBasics], SPYCRAFT);
  assert.equal(
    withTempForte.featStatus[revolverBasics.id]?.ok,
    false,
    "temporary forte.* bonus must not qualify permanent Revolver Basics"
  );

  // P2-2c: Temporary discountedSkillRanks must not qualify a permanent feat requiring cross-class skill ranks.
  const discountSystem = structuredClone(tempSystem);
  discountSystem.progression = [{ classId: soldier.system.identifier, skills: { science: 2 }, choices: {} }];
  const tempDiscountFeat = {
    id: "tempdiscount0001",
    name: "Temporary Cross-Class Discount",
    type: "feat",
    system: {
      tree: "basic",
      featKind: "temporary",
      bonuses: [{ target: "discountedSkillRanks", value: 3 }]
    }
  };
  const needsScience2 = {
    id: "needsscience0001",
    name: "Science Specialist",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "skill", key: "science", min: 2 }
    }
  };
  const withDiscount = computeAgent(
    structuredClone(discountSystem),
    [soldier, tempDiscountFeat, needsScience2],
    SPYCRAFT
  );
  assert.equal(
    withDiscount.featStatus[needsScience2.id]?.ok,
    false,
    "temporary discountedSkillRanks must not qualify permanent skill-rank feat"
  );

  // P2-3: Circular prerequisites through an `any` node with an unchecked non-feat alternative must not self-qualify.
  const cycleA = {
    id: "cyclefeatA000001",
    name: "Cycle Alpha",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: {
        type: "any",
        of: [
          { type: "ability", key: "dex", min: 15 },
          { type: "feat", name: "Cycle Beta" }
        ]
      }
    }
  };
  const cycleB = {
    id: "cyclefeatB000001",
    name: "Cycle Beta",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "feat", name: "Cycle Alpha" }
    }
  };
  const cycleSys = computeAgent(structuredClone(baseSystem), [scientist, cycleA, cycleB], SPYCRAFT);
  assert.equal(cycleSys.featStatus[cycleA.id]?.ok, false, "Cycle Alpha must not self-qualify with Dex 10");
  assert.equal(cycleSys.featStatus[cycleB.id]?.ok, false, "Cycle Beta must not self-qualify through Cycle Alpha");

  // P2-3b: Three-feat cycle bootstrapped by an unmet non-feat prerequisite (C needs Dex 15, A needs B or C, B needs A).
  const cycle3C = {
    id: "cycle3featC00001",
    name: "Cycle3 Gamma",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "ability", key: "dex", min: 15 }
    }
  };
  const cycle3A = {
    id: "cycle3featA00001",
    name: "Cycle3 Alpha",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: {
        type: "any",
        of: [
          { type: "feat", name: "Cycle3 Beta" },
          { type: "feat", name: "Cycle3 Gamma" }
        ]
      }
    }
  };
  const cycle3B = {
    id: "cycle3featB00001",
    name: "Cycle3 Beta",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "feat", name: "Cycle3 Alpha" }
    }
  };
  const cycle3Sys = computeAgent(structuredClone(baseSystem), [scientist, cycle3C, cycle3A, cycle3B], SPYCRAFT);
  assert.equal(cycle3Sys.featStatus[cycle3C.id]?.ok, false, "Cycle3 Gamma must fail with Dex 10");
  assert.equal(cycle3Sys.featStatus[cycle3A.id]?.ok, false, "Cycle3 Alpha must not stay qualified via Cycle3 Beta");
  assert.equal(cycle3Sys.featStatus[cycle3B.id]?.ok, false, "Cycle3 Beta must not stay qualified via Cycle3 Alpha");

  // P2-4: Non-feat prerequisite feedback cycle (Alpha needs Dex 15; Beta needs Alpha and grants abilities.dex +5).
  const fbAlpha = {
    id: "fbalpha000000001",
    name: "Feedback Alpha",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "ability", key: "dex", min: 15 }
    }
  };
  const fbBeta = {
    id: "fbbeta0000000001",
    name: "Feedback Beta",
    type: "feat",
    system: {
      tree: "basic",
      prerequisites: { type: "feat", name: "Feedback Alpha" },
      bonuses: [{ target: "abilities.dex", value: 5 }]
    }
  };
  const fbSys = computeAgent(structuredClone(baseSystem), [scientist, fbAlpha, fbBeta], SPYCRAFT);
  assert.equal(fbSys.featStatus[fbAlpha.id]?.ok, false, "Feedback Alpha must not qualify with Dex 10");
  assert.equal(fbSys.featStatus[fbBeta.id]?.ok, false, "Feedback Beta must not qualify through Feedback Alpha");
  assert.equal(fbSys.abilities.dex.value, 10, "Inactive Feedback Beta must not leak Dex +5");

  // P2-5: Snake Strike grants implicit sneak-attack dice and must not self-qualify under a sneakAttack prerequisite.
  const snakeStrike = {
    id: "snakestrike00001",
    name: "Snake Strike",
    type: "feat",
    system: {
      tree: "unarmedCombat",
      prerequisites: { type: "sneakAttack", min: 1 }
    }
  };
  const snakeSys = computeAgent(structuredClone(tempSystem), [soldier, snakeStrike], SPYCRAFT);
  assert.equal(
    snakeSys.featStatus[snakeStrike.id]?.ok,
    false,
    "Snake Strike must not self-qualify via its own sneak die"
  );
});
