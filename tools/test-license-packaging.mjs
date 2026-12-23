import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PACKAGE_CONTENT } from "./package.mjs";

// Every publishing workflow packages through tools/package.mjs (tools/test-bundle.mjs checks that).
test("every release archive includes the licensing scope and license texts", () => {
  assert.ok(PACKAGE_CONTENT.includes("LICENSING.md"), "tools/package.mjs omits LICENSING.md");
  assert.ok(PACKAGE_CONTENT.includes("LICENSES"), "tools/package.mjs omits LICENSES");
});

test("the OGL copy carries the rulebook's section 15 and this project's notice", () => {
  const ogl = readFileSync(new URL("../LICENSES/OGL-1.0a.txt", import.meta.url), "utf8");
  for (const entry of [
    "OPEN GAME LICENSE Version 1.0a",
    "Open Game License v1.0a Copyright 2000, Wizards of the Coast, Inc.",
    "Spycraft Soldier/Wheelman Class Guide Copyright 2003",
    "Spycraft Copyright 2005, Alderac Entertainment Group.",
    "The Field Agent's Handbook Copyright 2026"
  ])
    assert.ok(ogl.includes(entry), `LICENSES/OGL-1.0a.txt omits "${entry}"`);
});
