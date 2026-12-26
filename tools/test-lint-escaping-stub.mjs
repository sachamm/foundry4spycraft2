/**
 * The lint rule that a test's stand-in for escapeHTML must escape (tools/lint/escaping-stub.mjs). Each form is linted
 * with the repository's own configuration, as if it were a file under tools/, so the test also covers the rule's
 * wiring in eslint.config.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("..", import.meta.url)) });

/** How many stubs the rule reports in source linted as the named file. */
async function reports(source, filePath = "tools/test-lint-probe.mjs") {
  const [result] = await eslint.lintText(source, { filePath });
  assert.deepEqual(
    result.messages.filter(message => message.fatal),
    [],
    "the probe must parse"
  );
  return result.messages.filter(message => message.ruleId === "spycraft/escaping-stub").length;
}

const REJECTED = {
  "the String function": "globalThis.foundry = { utils: { escapeHTML: String } };",
  "an arrow through String": "globalThis.foundry = { utils: { escapeHTML: s => String(s) } };",
  "an identity arrow": "globalThis.foundry = { utils: { escapeHTML: text => text } };",
  "a quoted name": 'globalThis.foundry = { utils: { "escapeHTML": String } };',
  "a method": "globalThis.foundry = { utils: { escapeHTML(text) { return text; } } };",
  "an assignment": "foundry.utils.escapeHTML = String;",
  "an assignment by quoted name": 'foundry.utils["escapeHTML"] = String;',
  "an assignment that keeps an earlier one": "foundry.utils.escapeHTML ??= String;",
  "a stub that escapes only some characters":
    'globalThis.foundry = { utils: { escapeHTML: s => String(s).replaceAll("<", "&lt;") } };',
  "a local function of the same name": "const escapeHTML = String;\nglobalThis.foundry = { utils: { escapeHTML } };",
  "the same name from another file":
    'import { escapeHTML } from "./lib/other.mjs";\nglobalThis.foundry = { utils: { escapeHTML } };',
  "another export of the shared file":
    'import { randomID } from "./lib/fake-foundry.mjs";\nglobalThis.foundry = { utils: { escapeHTML: randomID } };',
  "a page's globals in a template string":
    "const SETUP = `globalThis.foundry = { utils: { escapeHTML: text => text } };`;",
  "an assignment in a template string": "const SETUP = `foundry.utils.escapeHTML = String;`;",
  "the escaper handed to a roll dialog": 'rollPipeline.dialog({ dialog: "knowledge", esc: String });'
};
for (const [name, source] of Object.entries(REJECTED))
  test(`lint rejects an escapeHTML stub: ${name}`, async () => {
    assert.equal(await reports(source), 1);
  });

const ACCEPTED = {
  "the shared function":
    'import { escapeHTML } from "./lib/fake-foundry.mjs";\nglobalThis.foundry = { utils: { escapeHTML } };',
  "the shared function under another name":
    'import { escapeHTML as safe } from "../lib/fake-foundry.mjs";\nfoundry.utils.escapeHTML = safe;',
  "the installed function handed on": "rollPipeline.dialog({ esc: globalThis.foundry?.utils.escapeHTML });",
  "the shared function read from its module":
    "foundry.utils.escapeHTML = (await import(`${origin}/tools/lib/fake-foundry.mjs`)).escapeHTML;",
  "a call in a template string":
    "const line = `<b>${foundry.utils.escapeHTML(name)}</b> foundry.utils.escapeHTML(name)`;",
  "another property": "globalThis.foundry = { utils: { randomID: String } };"
};
for (const [name, source] of Object.entries(ACCEPTED))
  test(`lint accepts ${name}`, async () => {
    assert.equal(await reports(source), 0);
  });

test("the rule covers fixtures and shared libraries, and lets the shared file hand out its own function", async () => {
  const stub = "foundry.utils.escapeHTML = String;";
  assert.equal(await reports(stub, "tools/fixtures/probe.mjs"), 1);
  assert.equal(await reports(stub, "tools/lib/probe.mjs"), 1);
  const own = "export const escapeHTML = String;\nexport const utils = { escapeHTML };";
  assert.equal(await reports(own, "tools/lib/fake-foundry.mjs"), 0);
});
