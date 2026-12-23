import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = fileURLToPath(new URL("./tests/", import.meta.url));
const CONFIG = fileURLToPath(new URL("./playwright.config.mjs", import.meta.url));
const CLI = createRequire(import.meta.url).resolve("@playwright/test/cli");

const slashed = path => path.replaceAll("\\", "/");

/** Every file under the layout test directory, as a path relative to it. */
function filesPresent() {
  return readdirSync(TEST_DIR, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => slashed(relative(TEST_DIR, resolve(entry.parentPath, entry.name))))
    .sort();
}

/** The files Playwright itself says `npm run test:layout` runs. It loads the specs but opens no browser. */
function filesInRun() {
  const env = { ...process.env };
  delete env.PLAYWRIGHT_JSON_OUTPUT_NAME;
  delete env.PLAYWRIGHT_JSON_OUTPUT_FILE;
  const listed = spawnSync(process.execPath, [CLI, "test", "--config", CONFIG, "--list", "--reporter=json"], {
    encoding: "utf8",
    env,
    maxBuffer: 256 * 1024 * 1024
  });
  assert.equal(listed.status, 0, `Playwright could not list the layout tests:\n${listed.stdout}\n${listed.stderr}`);
  const report = JSON.parse(listed.stdout);
  assert.deepEqual(report.errors, [], "Playwright reported errors while loading the specs");
  assert.equal(relative(TEST_DIR, report.config.rootDir), "", "the Playwright config no longer reads tools/tests");
  return [...new Set(report.suites.map(suite => slashed(suite.file)))].sort();
}

test("every file in tools/tests is part of the Playwright run", () => {
  const run = new Set(filesInRun());
  const leftOut = filesPresent().filter(file => !run.has(file));
  assert.deepEqual(
    leftOut,
    [],
    "npm run test:layout would skip these files without a word. A spec is named *.spec.mjs and holds at least one " +
      "test; anything else, such as a helper or a fixture, belongs in tools/lib."
  );
});
