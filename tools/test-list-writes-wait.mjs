import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "espree";
import { SPYCRAFT } from "../module/config.mjs";

// A button that rewrites a whole list reads it from the document. Pressed straight after typing in a row, it would
// read the list before the typed row has saved and send the old one after it (issue #652). Both halves are tested
// here: what the buttons do while a save is under way, and that no sheet has a list write that skips the wait.

class StubSheet {
  constructor(doc) {
    this.actor = this.item = this.document = doc;
    this.isEditable = true;
  }
  _prepareSubmitData(_event, _form, formData) {
    return formData.object;
  }
  // As Foundry's document sheet does: the form's data goes to the document, and the save ends with the answer.
  async _processSubmitData(_event, _form, submitData) {
    await this.document.update(submitData);
  }
}
globalThis.foundry = {
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet }
  }
};
globalThis.CONFIG = { SPYCRAFT };
const { SpycraftNpcSheet } = await import("../module/sheets/actor-sheet.mjs");
const { SpycraftItemSheet } = await import("../module/sheets/item-sheet.mjs");

/** A document on a server some way off: writes land in the order sent, and none lands before `answer()`. */
function remoteDocument(system) {
  let answer;
  const answered = new Promise(resolve => (answer = resolve));
  let queue = Promise.resolve();
  const doc = {
    system,
    update(patch) {
      const sent = structuredClone(patch);
      queue = queue
        .then(() => answered)
        .then(() => {
          for (const [path, value] of Object.entries(sent)) {
            const keys = path.split("."),
              last = keys.pop();
            keys.reduce((node, key) => node[key], doc)[last] = value;
          }
          return doc;
        });
      return queue;
    },
    answer
  };
  return doc;
}

/** Type in a field, then press a button before the server has answered the save the typing started. */
async function typeThenPress(sheet, typed, press) {
  const save = sheet._processSubmitData(null, null, sheet._prepareSubmitData(null, null, { object: typed }));
  const pressed = press();
  sheet.document.answer();
  await Promise.all([save, pressed]);
}

const quality = details => ({
  id: "all-thumbs",
  units: 1,
  details,
  level: 1,
  modifier: 0,
  linkedCost: 1,
  limited: false,
  caliber: 1
});
const npc = () =>
  new SpycraftNpcSheet(
    remoteDocument({
      npcProfile: {
        skills: [
          { key: "acrobatics", grade: 1 },
          { key: "analysis", grade: 1 }
        ],
        qualities: [quality(""), quality("")],
        equipment: { weapons: [1, 1], gear: [], vehicles: [] }
      }
    })
  );
const npcAction = (sheet, name, dataset = {}) =>
  SpycraftNpcSheet.DEFAULT_OPTIONS.actions[name].call(sheet, null, { dataset });

test("the NPC builder's add and remove buttons keep a row that is still saving", async () => {
  let sheet = npc();
  await typeThenPress(sheet, { "npcQuality.1.details": "Typed" }, () => npcAction(sheet, "npcAddQuality"));
  assert.deepEqual(
    sheet.actor.system.npcProfile.qualities.map(row => row.details),
    ["", "Typed", ""],
    "Add quality"
  );

  sheet = npc();
  await typeThenPress(sheet, { "npcSkill.1.grade": 7 }, () => npcAction(sheet, "npcAddSkill"));
  assert.deepEqual(
    sheet.actor.system.npcProfile.skills.map(row => row.grade),
    [1, 7, 1],
    "Add skill"
  );

  sheet = npc();
  await typeThenPress(sheet, { "npcPick.weapons.1": 4 }, () => npcAction(sheet, "npcAddPick", { category: "weapons" }));
  assert.deepEqual(sheet.actor.system.npcProfile.equipment.weapons, [1, 4, 1], "Add pick");

  sheet = npc();
  await typeThenPress(sheet, { "npcQuality.1.details": "Typed" }, () =>
    npcAction(sheet, "npcRemoveRow", { list: "qualities", index: "0" })
  );
  assert.deepEqual(
    sheet.actor.system.npcProfile.qualities.map(row => row.details),
    ["Typed"],
    "Remove"
  );
});

test("the item sheet's bonus buttons keep a row that is still saving", async () => {
  const item = () =>
    new SpycraftItemSheet(
      remoteDocument({
        bonuses: [
          { target: "", value: "0", level: 0 },
          { target: "", value: "0", level: 0 }
        ]
      })
    );
  const itemAction = (sheet, name, dataset = {}) =>
    SpycraftItemSheet.DEFAULT_OPTIONS.actions[name].call(sheet, null, { dataset });
  const typed = { "bonuses.1.target": "defense", "bonuses.1.value": "2" };

  let sheet = item();
  await typeThenPress(sheet, typed, () => itemAction(sheet, "addBonus"));
  assert.deepEqual(sheet.item.system.bonuses, [
    { target: "", value: "0", level: 0 },
    { target: "defense", value: "2", level: 0 },
    { target: "", value: "0", level: 0 }
  ]);

  sheet = item();
  await typeThenPress(sheet, typed, () => itemAction(sheet, "removeBonus", { index: "0" }));
  assert.deepEqual(sheet.item.system.bonuses, [{ target: "defense", value: "2", level: 0 }]);
});

// ---- Every list write on a sheet ------------------------------------------------------------------------------

const MODULE_DIR = fileURLToPath(new URL("../module/", import.meta.url));
const sources = dir =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".mjs"))
    .map(entry => join(entry.parentPath, entry.name));
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
// Calls whose result is a fresh copy of what the document holds: a list, or a record of lists.
const COPIES = new Set(["map", "filter", "slice", "concat", "flat", "flatMap", "toSpliced", "toSorted", "toReversed"]);
const isWait = node =>
  node.type === "AwaitExpression" &&
  node.argument.type === "CallExpression" &&
  node.argument.callee.type === "MemberExpression" &&
  node.argument.callee.object.type === "ThisExpression" &&
  node.argument.callee.property.name === "whenSaved";

/**
 * The list writes in one module: each `….update({ path: list })` whose value is an array, a copy made with
 * `structuredClone` or an array method, or a constant of the same function holding one. Each comes with the function
 * it is in and whether that function has awaited `this.whenSaved()` before it first reads the list.
 */
function listWrites(source) {
  const tree = parse(source, { ecmaVersion: "latest", sourceType: "module", range: true, loc: true });
  // Each node's parent, the function it is directly in, and each function's own nodes (not those of functions in it).
  const parents = new Map(),
    functions = new Map(),
    bodies = new Map(),
    nodes = [];
  (function walk(node, parent, fn) {
    parents.set(node, parent);
    functions.set(node, fn);
    nodes.push(node);
    if (fn) bodies.get(fn).push(node);
    if (FUNCTIONS.has(node.type)) bodies.set((fn = node), []);
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc" || key === "range") continue;
      for (const each of Array.isArray(child) ? child : [child])
        if (each && typeof each.type === "string") walk(each, node, fn);
    }
  })(tree, null, null);

  const functionOf = node => functions.get(node);
  const inside = fn => bodies.get(fn);
  const classOf = node => {
    for (let at = parents.get(node); at; at = parents.get(at))
      if (at.type === "ClassDeclaration" || at.type === "ClassExpression") return at;
    return null;
  };
  const nameOf = fn => {
    const owner = parents.get(fn),
      key = owner?.type === "VariableDeclarator" ? owner.id : owner?.key,
      className = classOf(fn)?.id?.name;
    const name = key ? (key.type === "PrivateIdentifier" ? `#${key.name}` : (key.name ?? key.value)) : "(function)";
    return className ? `${className}.${name}` : name;
  };
  const constant = (name, fn) =>
    inside(fn).find(node => node.type === "VariableDeclarator" && node.id.name === name && node.init)?.init;
  /** Where the list that `node` stands for is read from the document, or null when `node` is no list. */
  const listRead = (node, fn) => {
    if (node.type === "ArrayExpression") return node;
    if (node.type === "CallExpression") {
      const callee = node.callee;
      if (callee.type === "Identifier" && callee.name === "structuredClone") return node;
      if (callee.type === "MemberExpression" && COPIES.has(callee.property.name)) return node;
    }
    if (node.type === "Identifier") {
      const init = constant(node.name, fn);
      return init && init !== node ? listRead(init, fn) : null;
    }
    return null;
  };
  // A wait earlier in the function, or earlier in a function this one is written inside, has run by then.
  const waitedBefore = (node, fn) => {
    for (let at = fn; at; at = functionOf(at))
      if (inside(at).some(other => isWait(other) && other.range[1] <= node.range[0])) return true;
    return false;
  };

  const writes = [];
  for (const node of nodes) {
    if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") continue;
    if (node.callee.property.name !== "update") continue;
    const fn = functionOf(node);
    if (!fn) continue;
    const sent = node.arguments[0],
      patch = sent?.type === "Identifier" ? constant(sent.name, fn) : sent;
    if (patch?.type !== "ObjectExpression") continue;
    const reads = patch.properties
      .filter(property => property.type === "Property")
      .map(property => listRead(property.value, fn))
      .filter(Boolean);
    if (!reads.length) continue;
    const first = reads.reduce((a, b) => (a.range[0] <= b.range[0] ? a : b));
    let waits = waitedBefore(first, fn);
    // A private method with no wait of its own passes when it is only ever reached from code that has waited.
    const method = parents.get(fn);
    if (!waits && method?.type === "MethodDefinition" && method.key.type === "PrivateIdentifier") {
      const uses = nodes.filter(
        other =>
          other.type === "MemberExpression" &&
          other.property.type === "PrivateIdentifier" &&
          other.property.name === method.key.name
      );
      waits = uses.length > 0 && uses.every(use => functionOf(use) && waitedBefore(use, functionOf(use)));
    }
    writes.push({ name: nameOf(fn), line: node.loc.start.line, waits });
  }
  return writes;
}

test("the scan tells a list write that waits from one that does not", () => {
  const scan = body => listWrites(`class Sheet {\n${body}\n}`).map(write => [write.name, write.waits]);
  assert.deepEqual(
    scan(`static #add() {
      return this.actor.update({ "system.rows": [...this.actor.system.rows, {}] });
    }`),
    [["Sheet.#add", false]]
  );
  assert.deepEqual(
    scan(`static async #remove(event, target) {
      const rows = structuredClone(this.actor.system.rows);
      await this.whenSaved();
      rows.splice(Number(target.dataset.index), 1);
      return this.actor.update({ [\`system.\${target.dataset.list}\`]: rows });
    }`),
    [["Sheet.#remove", false]],
    "a wait after the list was read is too late"
  );
  assert.deepEqual(
    scan(`static async #remove(event, target) {
      await this.whenSaved();
      const rows = this.item.system.rows.map(row => ({ ...row }));
      const patch = { "system.rows": rows };
      return this.item.update(patch);
    }`),
    [["Sheet.#remove", true]]
  );
  assert.deepEqual(
    scan(`static #queued(event, target) {
      return (async () => {
        await this.whenSaved();
        return Sheet.#now.call(this, target);
      })();
    }
    static async #now(target) {
      return this.actor.update({ "system.rows": this.actor.system.rows.filter(row => row.id !== target.id) });
    }`),
    [["Sheet.#now", true]],
    "a helper reached only after a wait"
  );
  assert.deepEqual(
    scan(`static actions = { add: Sheet.#now };
    static #queued(event, target) {
      return (async () => {
        await this.whenSaved();
        return Sheet.#now.call(this, target);
      })();
    }
    static async #now(target) {
      return this.actor.update({ "system.rows": this.actor.system.rows.filter(row => row.id !== target.id) });
    }`),
    [["Sheet.#now", false]],
    "the same helper, also wired straight to a button"
  );
  assert.deepEqual(
    scan(`static #clear() {
      return this.actor.update({ "system.driver": "", "system.count": this.actor.system.count + 1 });
    }`),
    [],
    "a write of single values is not a list write"
  );
});

test("every sheet handler that writes a whole list waits for a save under way first", () => {
  const writes = sources(MODULE_DIR)
    .filter(path => !path.endsWith("save-feedback.mjs"))
    .flatMap(path => {
      const source = readFileSync(path, "utf8");
      // The wait belongs to sheets built on SaveFeedback; their handlers live in the sheet's own module.
      if (!source.includes("SaveFeedback(")) return [];
      const file = relative(MODULE_DIR, path).replaceAll("\\", "/");
      return listWrites(source).map(write => ({ ...write, file }));
    });
  const found = new Set(writes.map(write => `${write.file} ${write.name}`));
  for (const known of [
    "sheets/actor-sheet.mjs SpycraftAgentSheet.#onTodo",
    "sheets/actor-sheet.mjs SpycraftAgentSheet.#onAddRow",
    "sheets/actor-sheet.mjs SpycraftAgentSheet.#onRemoveRow",
    "sheets/actor-sheet.mjs SpycraftAgentSheet.#toggleFocusNow",
    "sheets/actor-sheet.mjs SpycraftNpcSheet.#onAddSkill",
    "sheets/actor-sheet.mjs SpycraftNpcSheet.#onAddQuality",
    "sheets/actor-sheet.mjs SpycraftNpcSheet.#onAddPick",
    "sheets/actor-sheet.mjs SpycraftNpcSheet.#onRemoveRow",
    "sheets/item-sheet.mjs SpycraftItemSheet.#onAddBonus",
    "sheets/item-sheet.mjs SpycraftItemSheet.#onRemoveBonus"
  ])
    assert.ok(found.has(known), `the scan no longer finds ${known}`);
  assert.deepEqual(
    writes.filter(write => !write.waits).map(write => `${write.file}:${write.line} ${write.name}`),
    [],
    "these write a whole list without `await this.whenSaved()` before reading it"
  );
});
