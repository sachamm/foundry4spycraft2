/**
 * The lint rule against handing a notification back to a caller (docs/architecture.md, "Adding an ability or action").
 * Each form is linted with the repository's own configuration, as if it were a file under module/, so the test also
 * covers the rule's wiring in eslint.config.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("..", import.meta.url)) });
// The rule is known by what it tells the author, whichever ESLint rule carries it.
const MESSAGE = /^A notification is truthy, so the caller reads this as done\./;

/** The rule's reports for source linted as the named file. */
async function reports(source, filePath = "module/apps/lint-probe.mjs") {
  const [result] = await eslint.lintText(source, { filePath });
  const fatal = result.messages.filter(message => message.fatal);
  assert.deepEqual(fatal, [], "the probe must parse");
  return result.messages.filter(message => MESSAGE.test(message.message));
}
const reported = async (source, filePath) => (await reports(source, filePath)).map(message => message.line);

const REJECTED = {
  "the plain form": "function step() {\n  return ui.notifications.warn('no');\n}",
  "an information notice": "function step() {\n  return ui.notifications.info('nothing to do');\n}",
  "an optional call": "function step() {\n  return ui.notifications?.warn('no');\n}",
  "an optional chain from ui": "function step() {\n  return ui?.notifications.warn('no');\n}",
  "an optional chain from globalThis": "function step() {\n  return globalThis.ui?.notifications?.warn('no');\n}",
  "an awaited notification": "async function step() {\n  return await ui.notifications.warn('no');\n}",
  "a conditional's first branch": "function step(ok) {\n  return ok ? ui.notifications.warn('no') : true;\n}",
  "a conditional's second branch": "function step(ok) {\n  return ok ? true : ui.notifications?.warn('no');\n}",
  "the right of &&": "function step(bad) {\n  return bad && ui.notifications.warn('no');\n}",
  "the right of ||": "function step(ok) {\n  return ok || ui.notifications.warn('no');\n}",
  "the left of ||": "function step() {\n  return ui.notifications?.warn('no') || null;\n}",
  "the left of ??": "function step() {\n  return ui.notifications?.warn('no') ?? null;\n}",
  "a nested operand": "function step(a, b) {\n  return a ? (b && ui.notifications.warn('no')) : true;\n}",
  "the last of a sequence": "function step(log) {\n  return (log(), ui.notifications.warn('no'));\n}",
  "an assignment's value": "let last;\nfunction step() {\n  return (last = ui.notifications.warn('no'));\n}",
  "an arrow's concise body": "const step = () =>\n  ui.notifications.warn('no');",
  "an arrow's optional call": "const step = () =>\n  ui.notifications?.warn('no');",
  "an arrow's conditional body": "const step = ok =>\n  ok ? true : ui.notifications.warn('no');",
  "a catch handler": "const step = work =>\n  work().catch(error =>\n    ui.notifications.warn(error.message));",
  "a returned catch handler":
    "function step(work) {\n  return work().catch(error =>\n    ui.notifications.warn(error.message));\n}",
  "a catch handler whose chain is handed on":
    "function step(work, keep) {\n  keep(work().catch(error =>\n    ui.notifications.warn(error.message)));\n}",
  "a catch handler whose chain is stored":
    "function step(work) {\n  const done = work().catch(error =>\n    ui.notifications.warn(error.message));\n  return done;\n}",
  "a method of the chain handed on":
    "function step(work, keep) {\n  keep(work().catch(error =>\n    ui.notifications.warn(error.message)).then);\n}",
  "a notification kept by ||=":
    "function step(notice, other) {\n  notice = ui.notifications.warn('no');\n  return (notice ||= other);\n}",
  "an awaited chain that is stored":
    "async function step(work) {\n  const done = await work().catch(error =>\n    ui.notifications.warn(error.message));\n  return done;\n}",
  "a catch handler whose value a later then reads":
    "function step(work, record) {\n  work()\n    .catch(error => ui.notifications.warn(error.message))\n    .then(result => record(Boolean(result)));\n}",
  "a catch handler followed by another method":
    "function step(work) {\n  work()\n    .catch(error => ui.notifications.warn(error.message))\n    .finally(() => null)\n    .then(String);\n}",
  "a variable": "function step() {\n  const notice = ui.notifications.warn('no');\n  return notice;\n}",
  "a variable assigned later":
    "function step(bad) {\n  let result = true;\n  if (bad) result = ui.notifications?.warn('no');\n  return result;\n}",
  "a variable set from another":
    "function step() {\n  const notice = ui.notifications.warn('no');\n  const result = notice;\n  return result;\n}",
  "a variable in an arrow's body": "const notice = ui.notifications.warn('no');\nconst step = () =>\n  notice;",
  "a level chosen at run time": "function step(level) {\n  return ui.notifications[level]('no');\n}"
};

for (const [name, source] of Object.entries(REJECTED))
  test(`lint rejects a returned notification: ${name}`, async () => {
    const lines = await reported(source);
    assert.equal(lines.length, 1, `expected one report, got ${lines.length}`);
  });

const ALLOWED = {
  "a notification that is not returned": "function step() {\n  ui.notifications.warn('no');\n  return false;\n}",
  "a catch handler on a dropped chain":
    "function step(work) {\n  work().catch(error => ui.notifications.warn(error.message));\n}",
  "a catch handler on an awaited dropped chain":
    "async function step(work) {\n  await work().catch(error => ui.notifications.warn(error.message));\n}",
  "a then handler on a dropped longer chain":
    "function step(work) {\n  work()\n    .then(line => line && ui.notifications.info(line))\n    .catch(() => null);\n}",
  "a catch handler on a chain discarded with void":
    "const step = work => void work().catch(error => ui.notifications.warn(error.message));",
  "a finally handler on a dropped chain":
    "function step(work) {\n  work().finally(() => ui.notifications.info('done'));\n}",
  "a catch handler on a dropped optional chain":
    "function step(work) {\n  work?.().catch(error => ui.notifications.warn(error.message));\n}",
  "a returned finally handler":
    "function step(work) {\n  return work().finally(() => ui.notifications.info('done'));\n}",
  "a stored finally handler":
    "function step(work) {\n  const done = work().finally(() => ui.notifications.info('done'));\n  return done;\n}",
  "a catch handler followed by finally on a dropped chain":
    "function step(work) {\n  work()\n    .catch(error => ui.notifications.warn(error.message))\n    .finally(() => null);\n}",
  "a helper from error-notices.mjs": "function step(refuse) {\n  return refuse('no');\n}",
  "an arrow with a block body": "const step = () => {\n  ui.notifications.warn('no');\n};",
  "a notification discarded with void": "const step = () => void ui.notifications.warn('no');",
  "a negated notification": "function step() {\n  return !ui.notifications.warn('no');\n}",
  "a conditional's test": "function step() {\n  return ui.notifications.warn('no') ? false : null;\n}",
  "the left of &&": "function step() {\n  return ui.notifications.warn('no') && false;\n}",
  "an earlier part of a sequence": "function step() {\n  return (ui.notifications.warn('no'), false);\n}",
  "an argument of the returned call": "function step(wrap) {\n  return wrap(ui.notifications.warn('no'));\n}",
  "a callback inside the returned call":
    "function step(run) {\n  return run(() => {\n    ui.notifications.warn('no');\n  });\n}",
  "a kept notification that stays local":
    "function step() {\n  const bar = ui.notifications.info('working', { progress: true });\n  bar.update({ pct: 1 });\n  return true;\n}",
  "a property of a kept notification":
    "function step() {\n  const bar = ui.notifications.info('working');\n  return bar.id;\n}",
  "a variable of the same name in another function":
    "function show() {\n  const result = ui.notifications.warn('no');\n  result.remove();\n}\nfunction step() {\n  const result = false;\n  return result;\n}",
  "a part taken out of a notification":
    "function step() {\n  const { id } = ui.notifications.warn('no');\n  return id;\n}",
  "a method that returns no notification": "function step(notice) {\n  return ui.notifications.has(notice);\n}",
  "removing a notification in an arrow's body": "const step = notice => ui.notifications.remove(notice);"
};

for (const [name, source] of Object.entries(ALLOWED))
  test(`lint allows ${name}`, async () => {
    assert.deepEqual(await reported(source), []);
  });

test("the rule's message names the helpers to use instead", async () => {
  const [message] = await reports("function step() {\n  return ui.notifications?.warn('no');\n}");
  assert.ok(message, "the optional call is reported");
  assert.match(message.message, /refuse\(…\), refuseStep\(…\) or decline\(…\)/);
  assert.equal(message.severity, 2);
});

test("the rule covers the system's entry file and leaves the tools alone", async () => {
  const source = "function step() {\n  return ui.notifications?.warn('no');\n}\nstep();";
  assert.deepEqual(await reported(source, "spycraft2.mjs"), [2]);
  assert.deepEqual(await reported(source, "tools/lint-probe.mjs"), []);
});
