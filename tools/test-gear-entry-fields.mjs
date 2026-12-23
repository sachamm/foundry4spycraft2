// The Request / Gear check dialog shows each Check only the fields it uses (style guide 3.3; #613).
import test from "node:test";
import assert from "node:assert/strict";
import { gearEntryFields, gearEntryValues } from "../module/apps/gear-acquisition.mjs";
import { optionsMarkup } from "../module/apps/dialog-kit.mjs";
import { whenMatches } from "../module/apps/conditional-fields.mjs";
import { PICK_CATEGORIES } from "../module/rules/gear-acquisition.mjs";
import { ORG } from "../module/rules/gc/organization.mjs";
import { setCampaignRulesSource } from "../module/rules/campaign-rules.mjs";

globalThis.game ??= { user: { isGM: true } };

const record = { initialized: true, picks: Object.fromEntries(PICK_CATEGORIES.map(k => [k, 1])), common: 1 };
const agent = (id, feats = [], limitedUses = [], extra = {}) => ({
  id,
  name: id,
  system: { activeFeatNames: feats, limitedUses, actionDice: { value: 3 }, ...extra },
  actionDiceFundingSystem: { actionDice: { value: 3 } },
  usagePeriods: {}
});
const plain = agent("plain");
const featured = agent(
  "featured",
  ["Political Clout", "Local Hero", "Office Gossip", "Personal Stash", "Total Control"],
  [
    { id: "sources", name: "Sources", workflow: "requestBenefit", consultSources: true },
    { id: "behind", name: "Behind the Scenes", workflow: "requestBenefit", hour: true },
    { id: "privileged", name: "Privileged", workflow: "requestBenefit", freePick: true }
  ]
);

/** Every named control and every paragraph of the dialog, each with the data-when rules of the elements around it. */
function parts(html) {
  const out = { controls: new Map(), notes: [] },
    stack = [];
  const tag = /<(\/?)(label|details|p|fieldset|input|select|textarea)\b([^>]*)>/g;
  for (let m; (m = tag.exec(html));) {
    const [, close, name, attrs] = m;
    const rules = () => stack.map(entry => entry.when).filter(Boolean);
    if (["input", "select", "textarea"].includes(name)) {
      const control = /\bname="([^"]+)"/.exec(attrs)?.[1];
      if (control && !/type="hidden"/.test(attrs)) out.controls.set(control, rules());
    } else if (close) stack.pop();
    else {
      stack.push({ when: /\bdata-when="([^"]+)"/.exec(attrs)?.[1] ?? null });
      if (name === "p")
        out.notes.push({ text: html.slice(tag.lastIndex, html.indexOf("</p>", tag.lastIndex)), rules: rules() });
    }
  }
  return out;
}
const shownFor = (rules, kind) => rules.every(rule => whenMatches(rule, name => (name === "kind" ? kind : "")));
const dialog = actor =>
  parts(
    String(
      optionsMarkup({
        fields: gearEntryFields(actor, { record, benefits: actor.system.limitedUses, funders: [actor] })
      })
    )
  );
const shown = (actor, kind) =>
  [...dialog(actor).controls]
    .filter(([, rules]) => shownFor(rules, kind))
    .map(([name]) => name)
    .sort();

test("a Gear check shows an agent with no conditional features only what it uses", () => {
  assert.deepEqual(shown(plain, "common"), ["kind", "name", "notIntel"]);
});

test("a Gear check adds the Personal Stash boxes for an agent with that feat, and no Request field", () => {
  assert.deepEqual(shown(featured, "common"), ["atHome", "kind", "name", "notIntel", "usePersonalStash"]);
});

test("a Request keeps every Request field and leaves out the Gear check's own", () => {
  assert.deepEqual(shown(plain, "request"), [
    "caliber",
    "category",
    "fund_plain",
    "kind",
    "location",
    "minuteAvailable",
    "name",
    "notIntel",
    "pick",
    "rapidCommunication",
    "teammatesConfirmed"
  ]);
  const request = shown(featured, "request");
  for (const name of ["requestAbility", "politicalOption", "politicalPowerRating", "hourAvailable", "sourcesOption"])
    assert.ok(request.includes(name), name);
  for (const name of ["originResource", "homeTurf", "requestTake10", "fund_featured"])
    assert.ok(request.includes(name), name);
  for (const name of ["atHome", "usePersonalStash"]) assert.ok(!request.includes(name), name);
});

test("the fields a campaign, an Agency Site or Procure adds are a Request's alone", () => {
  const settings = globalThis.game.settings;
  globalThis.game.settings = {
    get: (_scope, key) => (key === "organizations" ? { org: { agency: true, sites: [ORG.sites[0].id] } } : undefined)
  };
  setCampaignRulesSource(() => ({ historicalGear: true }));
  try {
    const intruder = agent("intruder", [], [], { classOptionSelections: [{ classId: "intruder", name: "Procure" }] });
    const added = ["agencySite", "itemYear", "useProcure"];
    for (const name of added) assert.ok(shown(intruder, "request").includes(name), name);
    assert.deepEqual(shown(intruder, "common"), ["kind", "name", "notIntel"]);
  } finally {
    globalThis.game.settings = settings;
    setCampaignRulesSource(null);
  }
});

test("every field belongs to both Checks or to exactly one, and no note about a Request shows on a Gear check", () => {
  for (const actor of [plain, featured]) {
    const { controls, notes } = dialog(actor);
    for (const [name, rules] of controls)
      assert.ok(shownFor(rules, "request") || shownFor(rules, "common"), `${name} shows for some Check`);
    for (const note of notes.filter(n => shownFor(n.rules, "common")))
      assert.doesNotMatch(note.text, /Request(?! benefit cannot)|Shaken|Sources|Privileged/, note.text);
    assert.ok(
      notes.some(n => shownFor(n.rules, "common") && !shownFor(n.rules, "request")),
      "a Gear check note"
    );
  }
});

test("values typed for the other Check are left out of the entry", () => {
  const typed = {
    kind: "common",
    name: "Rope",
    notIntel: true,
    requestAbility: "sources",
    pick: "R",
    category: "R",
    caliber: "3",
    location: "nearCity",
    rapidCommunication: true,
    fund_a: "2",
    fundPool_a_p1: "1",
    teammatesConfirmed: true,
    atHome: true,
    usePersonalStash: true
  };
  assert.deepEqual(gearEntryValues(typed), {
    kind: "common",
    name: "Rope",
    notIntel: true,
    atHome: true,
    usePersonalStash: true
  });
  const request = gearEntryValues({ ...typed, kind: "request" });
  assert.equal(request.usePersonalStash, undefined);
  assert.equal(request.atHome, undefined);
  assert.equal(request.fund_a, "2");
  assert.equal(request.pick, "R");
});
