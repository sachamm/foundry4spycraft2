import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as espree from "espree";
import { quickDefensePlan } from "../module/apps/incoming-defense.mjs";
import { skillDialogOwnership } from "../module/rolls/dialogs/skill.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FEATS = JSON.parse(readFileSync(join(ROOT, "src/data/feats.json"), "utf8"));
const FEAT_NAMES = new Set(FEATS.map(f => f.name));
const FEAT_NAMES_NORM = new Set(FEATS.map(f => f.name.toLowerCase().replace(/[^a-z0-9]/g, "")));

const FEAT_COLLECTION_RE =
  /^(?:activeFeatNames|featNames|feats|activeFeats|knownFeats|ownedFeats|chosenFeats|combatFeats|rangedFeats)$/;
const FEAT_HELPER_RE = /^(?:hasFeat|hasActiveFeat|hasFeatName|featActive|activeFeat|ownsFeat|requireFeat)$/;
const SKIP_FILES = new Set([
  "module/rules/tables.mjs",
  "module/rules/rule-name-index.mjs",
  "module/rules/rule-references.mjs"
]);

function walkMjs(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMjs(p));
    else if (entry.name.endsWith(".mjs")) out.push(p);
  }
  return out;
}

function exprName(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed) return node.property.name;
  if (node.type === "ChainExpression") return exprName(node.expression);
  if (node.type === "LogicalExpression") return exprName(node.left);
  return "";
}

function nodeContainsIdent(node, target) {
  if (!node || typeof node !== "object") return false;
  if (node.type === "Identifier" && node.name === target) return true;
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const val = node[key];
    if (Array.isArray(val)) {
      if (val.some(child => nodeContainsIdent(child, target))) return true;
    } else if (val && typeof val.type === "string") {
      if (nodeContainsIdent(val, target)) return true;
    }
  }
  return false;
}

function collectFeatReferences() {
  const refs = [];
  const add = (file, line, value, context, normalized = false) => {
    if (typeof value !== "string" || !value.trim()) return;
    refs.push({ file, line, value, context, normalized });
  };

  for (const abs of walkMjs(join(ROOT, "module"))) {
    const file = relative(ROOT, abs).replaceAll("\\", "/");
    if (SKIP_FILES.has(file)) continue;
    const code = readFileSync(abs, "utf8");
    const ast = espree.parse(code, { ecmaVersion: "latest", sourceType: "module", loc: true });
    const normFeatsFile = /\bnormFeat\b/.test(code);
    const inRules = file.startsWith("module/rules/") && file !== "module/rules/references.mjs";

    const visit = node => {
      if (!node || typeof node !== "object") return;
      if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" && !node.callee.computed) {
        const prop = node.callee.property.name;
        if (
          (prop === "includes" || prop === "has") &&
          node.arguments[0]?.type === "Literal" &&
          typeof node.arguments[0].value === "string"
        ) {
          const objName = exprName(node.callee.object);
          if (FEAT_COLLECTION_RE.test(objName)) {
            const val = node.arguments[0].value;
            add(file, node.loc.start.line, val, `${objName}.${prop}`, normFeatsFile && /^[a-z0-9]+$/.test(val));
          }
        }
        if (["some", "map", "filter", "every"].includes(prop) && node.callee.object?.type === "ArrayExpression") {
          const fn = node.arguments[0];
          if (fn && nodeContainsIdent(fn, "activeFeatNames")) {
            for (const el of node.callee.object.elements) {
              if (el?.type === "Literal" && typeof el.value === "string") {
                add(file, el.loc.start.line, el.value, `Array.${prop}(activeFeatNames)`);
              }
            }
          }
        }
        if (["some", "filter"].includes(prop) && FEAT_COLLECTION_RE.test(exprName(node.callee.object))) {
          const checkBody = n => {
            if (!n || typeof n !== "object") return;
            if (
              n.type === "CallExpression" &&
              n.callee?.type === "MemberExpression" &&
              n.callee.property?.name === "includes" &&
              n.callee.object?.type === "ArrayExpression"
            ) {
              for (const el of n.callee.object.elements) {
                if (el?.type === "Literal" && typeof el.value === "string") {
                  add(file, el.loc.start.line, el.value, `activeFeatNames.${prop}(Array.includes)`);
                }
              }
            }
            for (const k of Object.keys(n)) {
              if (k === "loc" || k === "start" || k === "end") continue;
              const v = n[k];
              if (Array.isArray(v)) v.forEach(checkBody);
              else if (v && typeof v.type === "string") checkBody(v);
            }
          };
          checkBody(node.arguments[0]);
        }
      }
      if (
        node.type === "CallExpression" &&
        node.callee?.type === "Identifier" &&
        FEAT_HELPER_RE.test(node.callee.name)
      ) {
        for (const arg of node.arguments) {
          if (arg.type === "Literal" && typeof arg.value === "string") {
            add(file, node.loc.start.line, arg.value, node.callee.name);
          }
        }
      }
      if (
        inRules &&
        node.type === "Property" &&
        !node.computed &&
        node.key?.type === "Identifier" &&
        node.key.name === "feat" &&
        node.value?.type === "Literal" &&
        typeof node.value.value === "string"
      ) {
        add(file, node.loc.start.line, node.value.value, "{ feat: ... }");
      }
      for (const key of Object.keys(node)) {
        if (key === "loc" || key === "start" || key === "end") continue;
        const val = node[key];
        if (Array.isArray(val)) val.forEach(visit);
        else if (val && typeof val.type === "string") visit(val);
      }
    };
    visit(ast);

    if (/\b(?:const|let|function)\s+has\b[^;\n]*(?:activeFeatNames|feats|featNames)/.test(code)) {
      for (const m of code.matchAll(/\bhas\(\s*["']([^"']+)["']\s*\)/g)) {
        const line = code.slice(0, m.index).split("\n").length;
        add(file, line, m[1], "has(...)");
      }
    }
  }
  return refs;
}

test("every feat name compared in module/ exists in src/data/feats.json", () => {
  const refs = collectFeatReferences();
  assert.ok(refs.length >= 400, `expected to scan hundreds of feat comparisons, found ${refs.length}`);
  const unexpected = [];
  for (const ref of refs) {
    const valid = ref.normalized ? FEAT_NAMES_NORM.has(ref.value) : FEAT_NAMES.has(ref.value);
    if (!valid) unexpected.push(`${ref.file}:${ref.line} [${ref.context}] "${ref.value}"`);
  }
  assert.deepEqual(
    unexpected,
    [],
    `Feat names compared in module/ missing from src/data/feats.json:\n${unexpected.join("\n")}`
  );
});

test("quickDefensePlan gates active Whirling Stance through the general stance input, not a feat name", () => {
  const baseActor = system => ({
    type: "agent",
    uuid: "Actor.a1",
    isOwner: true,
    items: [],
    system: {
      level: 5,
      defense: { total: 14, base: 10, dexterity: 2, class: 2, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false },
      conditionContext: {},
      ...system
    }
  });
  const idle = quickDefensePlan(
    baseActor({ activeFeatNames: ["Staff Basics"] }),
    { coverStatus: "known" },
    { actors: [] }
  );
  assert.equal(
    idle.openInputs.some(i => i.id === "stance" || i.id === "whirling"),
    false
  );
  const whirling = quickDefensePlan(
    baseActor({
      activeFeatNames: ["Staff Basics"],
      combatStance: { version: 1, id: "s1", key: "whirling" }
    }),
    { coverStatus: "known" },
    { actors: [] }
  );
  assert.equal(
    whirling.openInputs.some(i => i.id === "stance"),
    true
  );
});

test("skillDialogOwnership gates Networking contact timing reductions on logged system.contacts", () => {
  const withContact = skillDialogOwnership(
    {
      type: "agent",
      system: {
        activeFeatNames: [],
        contacts: [{ name: "Mina", rank: 2 }],
        skillTotals: { networking: { ranks: 4 } }
      }
    },
    "networking",
    []
  );
  assert.equal(withContact.timingReductionOptions.has("contactMission"), true);
  assert.equal(withContact.timingReductionOptions.has("contactFeat"), true);

  const featOnly = skillDialogOwnership(
    {
      type: "agent",
      system: {
        activeFeatNames: ["Street Contacts"],
        contacts: [],
        skillTotals: { networking: { ranks: 4 } }
      }
    },
    "networking",
    []
  );
  assert.equal(featOnly.timingReductionOptions.has("contactMission"), false);
  assert.equal(featOnly.timingReductionOptions.has("contactFeat"), false);
});
