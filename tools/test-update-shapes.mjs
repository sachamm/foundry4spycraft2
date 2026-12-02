import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "espree";

// A document update with `recursive: false` replaces every top-level object it names. For a dotted key such as
// "system.hazards" that means the whole of `system`, which resets the character to defaults. Replace one field
// with the "==" key instead ("system.==hazards"). Local `updateSource` copies of whole documents are not affected.
function sources(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith(".mjs") ? [path] : [];
  });
}

test("no document update() call is non-recursive", () => {
  const offenders = [];
  for (const file of [...sources("module"), "spycraft2.mjs"]) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (/\.update\(/.test(line) && /recursive:\s*false/.test(line)) offenders.push(`${file}:${index + 1}`);
      });
  }
  assert.deepEqual(offenders, []);
});

test("document deletion keys use native operators through the compatibility helper", () => {
  const offenders = [];
  for (const file of sources("module").filter(file => !file.endsWith("record-patch.mjs"))) {
    const source = readFileSync(file, "utf8");
    const walk = node => {
      if (!node || typeof node !== "object") return;
      const key =
        node.type === "Property"
          ? node.key
          : node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && node.left.computed
            ? node.left.property
            : null;
      if (key?.range && source.slice(...key.range).includes("-=")) offenders.push(file);
      for (const [key, value] of Object.entries(node)) {
        if (key === "range") continue;
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object") walk(value);
      }
    };
    walk(parse(source, { ecmaVersion: "latest", sourceType: "module", range: true }));
  }
  assert.deepEqual(
    offenders,
    [],
    "Use deletionEntry or deletionPatch; only the compatibility helper emits legacy keys."
  );
});
