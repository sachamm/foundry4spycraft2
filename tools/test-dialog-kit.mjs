import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { esc, markup, markupFragment, raw } from "../module/html.mjs";
import { fieldMarkup, fieldsMarkup, optionsMarkup } from "../module/dialog-fields.mjs";
import { byUserId, isLeadGM, primaryWriterFor } from "../module/writers.mjs";
import * as kit from "../module/apps/dialog-kit.mjs";

test("esc matches the old local helper: Foundry's escapeHTML on a string, nothing for null", () => {
  const name = `O'Brien & <Sons> "Ltd"`;
  assert.equal(esc(name), "O&#x27;Brien &amp; &lt;Sons&gt; &quot;Ltd&quot;");
  assert.equal(esc(null), "");
  assert.equal(esc(undefined), "");
  assert.equal(esc(0), "0");
  // With Foundry loaded, its own function does the work, so output is what the rest of the system writes.
  // eslint-disable-next-line spycraft/escaping-stub -- a marker, to show whose function did the work
  globalThis.foundry = { utils: { escapeHTML: text => `[${text}]` } };
  try {
    assert.equal(esc("x"), "[x]");
  } finally {
    delete globalThis.foundry;
  }
});

test("markup escapes each value once, joins lists, skips empty values and keeps fragments and raw markup", () => {
  const rows = [{ name: "A & B" }, { name: "<C>" }];
  assert.equal(
    markup`<ul>${rows.map(row => markupFragment`<li>${row.name}</li>`)}</ul>`,
    "<ul><li>A &amp; B</li><li>&lt;C&gt;</li></ul>"
  );
  assert.equal(markup`<p>${null}${undefined}${false}${0}</p>`, "<p>0</p>");
  assert.equal(
    markup`<p title="${'"quoted"'}">${raw("<b>kept</b>")}</p>`,
    '<p title="&quot;quoted&quot;"><b>kept</b></p>'
  );
  // A finished markup string is text to another template, so it is escaped rather than trusted.
  assert.equal(markup`${markup`<b>x</b>`}`, "&lt;b&gt;x&lt;/b&gt;");
  assert.equal(typeof markup`x`, "string");
  assert.equal(String(markupFragment`<i>${"&"}</i>`), "<i>&amp;</i>");
});

test("the dialog kit re-exports the shared helpers under one import", () => {
  for (const name of [
    "esc",
    "markup",
    "markupFragment",
    "raw",
    "fieldMarkup",
    "fieldsMarkup",
    "optionsMarkup",
    "refuse",
    "isLeadGM",
    "primaryWriterFor"
  ])
    assert.equal(typeof kit[name], "function", name);
  assert.equal(kit.fieldMarkup, fieldMarkup);
  assert.equal(kit.fieldsMarkup, fieldsMarkup);
  assert.equal(kit.optionsMarkup, optionsMarkup);
});

test("fieldMarkup builds escaped fieldset, details, conditional required and note class attributes", () => {
  const html = fieldsMarkup([
    {
      details: "A & B",
      fields: [
        {
          fieldset: "Section <1>",
          when: "mode=a",
          fields: [
            { number: "n", label: "Count", min: 1, requiredWhen: "mode=a;id=" },
            { select: "s", label: "Pick", blank: "None", required: true, options: [["x", "<X>"]] },
            { note: "Hint & note", className: "hint" }
          ]
        }
      ]
    }
  ]);
  assert.equal(
    html,
    '<details><summary>A &amp; B</summary><fieldset data-when="mode=a"><legend>Section &lt;1&gt;</legend><label>Count <input name="n" type="number" min="1" data-sc2-required-when="mode=a;id=" /></label><label>Pick <select name="s" required><option value="">None</option><option value="x">&lt;X&gt;</option></select></label><p class="hint">Hint &amp; note</p></fieldset></details>'
  );
});

test("fieldMarkup emits escaped data-detail on select options that provide a third element (B-044)", () => {
  const html = fieldMarkup({
    select: "mode",
    label: "Who rolls",
    selected: "highest",
    options: [
      ["each", "Each agent"],
      ["highest", "Team check (highest)", 'One success serves "all" & highest bonus rolls.']
    ]
  });
  assert.equal(
    String(html),
    '<label>Who rolls <select name="mode"><option value="each">Each agent</option><option value="highest" data-detail="One success serves &quot;all&quot; &amp; highest bonus rolls." selected>Team check (highest)</option></select></label>'
  );
});

test("one writer per character: the active GC, else the connected owner whose id sorts first", () => {
  const owner = id => ({ id, active: true });
  const actor = { testUserPermission: (user, level) => level === "OWNER" && user.owns !== false };
  const users = [owner("b"), owner("a"), { id: "0", active: false }, { ...owner("c"), owns: false }];
  assert.equal(primaryWriterFor(actor, { users }).id, "a");
  const gm = { id: "gm" };
  assert.equal(primaryWriterFor(actor, { users: Object.assign([...users], { activeGM: gm }) }), gm);
  assert.equal(primaryWriterFor(actor, { users: [] }), null);
  assert.equal(primaryWriterFor(actor, {}), null);
});

test("with no GC connected, the writer is chosen by code unit, the same on every client whatever its language", () => {
  // Collation puts "aaa" before "BBB"; by code unit "B" (66) comes before "a" (97). Foundry ids mix both cases.
  const owner = id => ({ id, active: true });
  const actor = { testUserPermission: () => true };
  assert.equal(primaryWriterFor(actor, { users: [owner("aaa"), owner("BBB")] }).id, "BBB");
  assert.equal(primaryWriterFor(actor, { users: [owner("BBB"), owner("aaa")] }).id, "BBB");
  assert.equal(primaryWriterFor(actor, { users: [owner("b9"), owner("bA"), owner("ba")] }).id, "b9");
  assert.deepEqual(
    [owner("z"), owner("Z"), owner("0"), owner("a")].sort(byUserId).map(user => user.id),
    ["0", "Z", "a", "z"]
  );
});

test("only the active GC's own client leads", () => {
  assert.equal(isLeadGM({ user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" } } }), true);
  assert.equal(isLeadGM({ user: { id: "gm2", isGM: true }, users: { activeGM: { id: "gm" } } }), false);
  assert.equal(isLeadGM({ user: { id: "p", isGM: false }, users: { activeGM: { id: "p" } } }), false);
  assert.equal(isLeadGM({ user: { id: "gm", isGM: true }, users: {} }), false);
  assert.equal(isLeadGM({}), false);
});

test("a check field marked as a choice is never ticked for the table (#232)", () => {
  const html = String(fieldMarkup({ check: "sameConfirmed", choice: true, label: "Same source" }));
  assert.match(html, /name="sameConfirmed" type="checkbox" data-sc2-choice/);
  assert.doesNotMatch(String(fieldMarkup({ check: "x", label: "X" })), /data-sc2-choice/);
});

test("the NPC purely-mental and same-grapple boxes are choices, never ticked for the table (#232)", () => {
  const source = readFileSync(new URL("../module/apps/gc/npc-play.mjs", import.meta.url), "utf8");
  const kitBoxes = [...source.matchAll(/\{\s*check: "(purelyMentalConfirmed|grappleAllSourcesConfirmed)",([^}]*)\}/g)];
  const rawBoxes = [...source.matchAll(/<input name="purelyMentalConfirmed"[^>]*>/g)];
  assert.ok(kitBoxes.length >= 2 && rawBoxes.length >= 1);
  for (const [, name, rest] of kitBoxes) assert.match(rest, /choice: true/, name);
  for (const [box] of rawBoxes) assert.match(box, /data-sc2-choice/);
});

test("the skill roll's purely-mental and same-grapple boxes are choices, never ticked for the table (#232)", () => {
  const template = readFileSync(new URL("../templates/rolls/skill-options.hbs", import.meta.url), "utf8");
  for (const name of ["purelyMentalConfirmed", "grappleAllSourcesConfirmed"]) {
    const box = template.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0];
    assert.ok(box, name);
    assert.match(box, /data-sc2-choice/, name);
  }
});
