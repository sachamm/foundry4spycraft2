/**
 * The action names an application registers, read from its source: the keys of every `actions: { … }` object,
 * including names passed to helpers spread into it (`...actorMethods("a", "b")`, `...actorWorkflows({ c, d: fn })`),
 * of a module's `const …_ACTIONS = { … }` that a view spreads into its own (the console's kept tools), and of the
 * object passed to the console's `registerConsoleActions(owner, { … })`.
 */
import * as espree from "espree";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const sources = dir =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".mjs") ? [path] : [];
  });

const keyName = key => (key.type === "Identifier" ? key.name : typeof key.value === "string" ? key.value : null);

function namesIn(object, names) {
  for (const property of object.properties) {
    if (property.type === "Property") {
      const name = property.computed ? null : keyName(property.key);
      if (name) names.add(name);
    } else if (property.type === "SpreadElement" && property.argument.type === "CallExpression") {
      for (const argument of property.argument.arguments) {
        if (argument.type === "Literal" && typeof argument.value === "string") names.add(argument.value);
        else if (argument.type === "ObjectExpression") namesIn(argument, names);
      }
    }
  }
}

/** Every action name registered by the modules under the given directories. */
export function registeredActions(...dirs) {
  const names = new Set();
  for (const file of dirs.flatMap(sources)) {
    const source = readFileSync(file, "utf8");
    if (!/actions|_ACTIONS/i.test(source)) continue;
    const ast = espree.parse(source, { ecmaVersion: "latest", sourceType: "module" });
    (function visit(node) {
      if (!node || typeof node.type !== "string") return;
      if (node.type === "Property" && !node.computed && keyName(node.key) === "actions") {
        if (node.value.type === "ObjectExpression") namesIn(node.value, names);
      }
      if (
        node.type === "VariableDeclarator" &&
        node.id.type === "Identifier" &&
        /_ACTIONS$/.test(node.id.name) &&
        node.init?.type === "ObjectExpression"
      )
        namesIn(node.init, names);
      if (
        node.type === "CallExpression" &&
        node.callee.type === "Identifier" &&
        node.callee.name === "registerConsoleActions" &&
        node.arguments[1]?.type === "ObjectExpression"
      )
        namesIn(node.arguments[1], names);
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value.type === "string") visit(value);
      }
    })(ast);
  }
  return names;
}

/**
 * The action names one sheet class answers to, read from the loaded class: every `DEFAULT_OPTIONS.actions` up its
 * class chain, which is what Foundry merges into the `options.actions` it looks a pressed button up in.
 */
export function sheetActions(sheet) {
  const names = new Set();
  for (let cls = sheet; typeof cls === "function" && cls !== Function.prototype; cls = Object.getPrototypeOf(cls))
    if (Object.hasOwn(cls, "DEFAULT_OPTIONS"))
      for (const name of Object.keys(cls.DEFAULT_OPTIONS?.actions ?? {})) names.add(name);
  return names;
}
