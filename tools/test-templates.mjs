/**
 * The real templates, compiled and rendered outside Foundry. Catches a template that no longer parses, a partial
 * path that points nowhere, a helper nobody registers, and a helper that throws on the values a sheet can pass.
 */
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { registeredActions, sheetActions } from "./lib/sheet-actions.mjs";
import {
  BUILTIN_HELPERS,
  createEnvironment,
  everything,
  foundryHelperNames,
  inlinedSource,
  ROOT,
  sourceOf,
  templateCalls,
  templatePaths
} from "./lib/hbs-harness.mjs";

const SYSTEM = "systems/spycraft2/templates/";
const paths = templatePaths();
const known = new Set([
  ...BUILTIN_HELPERS,
  ...foundryHelperNames(),
  "sc2signed",
  "sc2options",
  "sc2eq",
  "sc2lt",
  "sc2slot",
  "sc2tip",
  "sc2ruletip"
]);

test("every template parses and calls only registered helpers and existing partials", () => {
  assert.ok(paths.length > 20, "templates found");
  const problems = [];
  for (const path of paths) {
    const { helpers, partials } = templateCalls(sourceOf(path));
    for (const helper of helpers) if (!known.has(helper)) problems.push(`${path}: unknown helper ${helper}`);
    for (const partial of partials) if (!paths.includes(partial)) problems.push(`${path}: missing partial ${partial}`);
  }
  assert.deepEqual(problems, []);
});

test("the templates use the common helpers the stand-ins cover", () => {
  const used = new Set(paths.flatMap(path => [...templateCalls(sourceOf(path)).helpers]));
  for (const name of ["localize", "selectOptions", "checked", "sc2signed", "sc2tip"]) assert.ok(used.has(name), name);
});

test("every template renders with every branch taken, and with none", () => {
  const env = createEnvironment();
  for (const path of paths) {
    for (const [label, context] of [
      ["full", everything()],
      ["empty", {}]
    ]) {
      let html;
      assert.doesNotThrow(() => {
        html = env.render(path, context, { root: context });
      }, `${path} (${label} context)`);
      assert.equal(typeof html, "string");
      // With nothing set, "TYPES.Item.undefined" from a concat is expected; a stray object or NaN never is.
      const raw = label === "full" ? /\[object Object\]|undefined|NaN/ : /\[object Object\]|NaN/;
      assert.doesNotMatch(html, raw, `${path} (${label}) printed a raw value`);
    }
  }
});

test("every partial a template calls is preloaded by the sheet part that renders it", () => {
  const sheets = [
    "module/sheets/actor-sheet.mjs",
    "module/sheets/item-sheet.mjs",
    "module/sheets/vehicle-sheet.mjs",
    "module/apps/gc/console.mjs",
    "module/apps/gc/missions/summary-page/sheet.mjs",
    // The console shell loads the shared value-button partial before it draws any view (`loadValueButtonPartial`).
    "module/apps/gc/missions/console/value-button.mjs"
  ]
    .map(file => readFileSync(join(ROOT, file), "utf8"))
    .join("\n");
  const partials = new Set(paths.flatMap(path => [...templateCalls(sourceOf(path)).partials]));
  assert.ok(partials.size > 10);
  for (const partial of partials) {
    const rest = partial.slice(SYSTEM.length),
      inFolder = rest.replace(/^(actor|item)\//, ""),
      name = rest
        .split("/")
        .pop()
        .replace(/\.hbs$/, "");
    // Listed by full path, as `${TPL}/…`, or by name in the Play tab's list of partials.
    const listed =
      sheets.includes(`"${partial}"`) ||
      sheets.includes(`\${TPL}/${inFolder}\``) ||
      (rest.startsWith("actor/play/") && sheets.includes(`"${name}"`));
    assert.ok(listed, `${partial} is preloaded by a sheet part`);
  }
});

test("the Play tab renders the same markup as one file did (whitespace aside)", () => {
  const env = createEnvironment(),
    whole = createEnvironment({
      sources: { [`${SYSTEM}actor/agent-main.hbs`]: inlinedSource(`${SYSTEM}actor/agent-main.hbs`) }
    });
  const squash = html => html.replace(/\s+/g, " ");
  for (const context of [everything(), {}]) {
    const split = env.render(`${SYSTEM}actor/agent-main.hbs`, context, { root: context });
    assert.equal(squash(split), squash(whole.render(`${SYSTEM}actor/agent-main.hbs`, context, { root: context })));
  }
});

const SHEET_TEMPLATES = paths.filter(path =>
  /templates\/(actor\/(agent-|play\/|parts\/|npc-|vehicle-sheet)|item\/|apps\/)/.test(path)
);

test("sheet, catalog and console templates author buttons, not action links, and every button has a name", () => {
  assert.ok(SHEET_TEMPLATES.length > 20);
  const env = createEnvironment();
  for (const path of SHEET_TEMPLATES) {
    const source = sourceOf(path);
    const links = [...source.matchAll(/<a [^>]*data-action="(?!tab")[^"]*"/g)].map(([link]) => link);
    assert.deepEqual(links, [], `${path} still authors action links`);
    const context = everything();
    const html = env.render(path, context, { root: context });
    for (const [button, attrs, inner] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
      const text = inner.replace(/<[^>]+>/g, "").trim();
      assert.ok(text || /aria-label="[^"]+"/.test(attrs), `${path}: unnamed button ${button.slice(0, 120)}`);
      assert.match(attrs, /type="button"/, `${path}: ${button.slice(0, 120)}`);
    }
  }
});

test("every class-ability control runs a sheet action and shows an English string", async () => {
  const { CLASS_ABILITY_CONTROLS, classAbilityControl } = await import("../module/sheets/class-ability-controls.mjs");
  const actions = registeredActions(join(ROOT, "module/sheets"));
  const english = JSON.parse(readFileSync(join(ROOT, "lang/en.json"), "utf8"));
  const lookup = key => key.split(".").reduce((node, part) => node?.[part], english);
  const controls = [...Object.values(CLASS_ABILITY_CONTROLS), classAbilityControl("unknown")];
  assert.ok(controls.length > 30);
  for (const control of controls) {
    if (control.action) assert.ok(actions.has(control.action), control.action);
    for (const key of [control.label, control.text, control.playerText].filter(Boolean))
      assert.equal(typeof lookup(key), "string", key);
    assert.ok(control.action || control.text, JSON.stringify(control));
  }
  assert.equal(classAbilityControl(undefined), classAbilityControl("unknown"));
});

const actionsNamedIn = path => [...sourceOf(path).matchAll(/data-action="([A-Za-z]\w*)"/g)].map(([, action]) => action);
// Actions Foundry's own document sheets provide.
const FOUNDRY_ACTIONS = new Set(["editImage", "tab"]);

/**
 * The document sheets, loaded as Foundry would load them. `also` lists templates a sheet picks when it draws, and
 * `neverDrawn` the actions its templates name only in a branch the sheet never takes.
 */
async function documentSheets() {
  // Foundry is not here; the sheet classes only need something to extend.
  class StubSheet {}
  globalThis.foundry ??= {
    applications: {
      api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
      sheets: { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet }
    }
  };
  const { SpycraftAgentSheet, SpycraftNpcSheet } = await import("../module/sheets/actor-sheet.mjs");
  const { SpycraftItemSheet } = await import("../module/sheets/item-sheet.mjs");
  const { SpycraftVehicleSheet } = await import("../module/sheets/vehicle-sheet.mjs");
  return [
    // parts/hazards.hbs draws the NPC's Drained block from `npcDrained`, which the agent sheet never sets.
    { name: "agent", sheet: SpycraftAgentSheet, neverDrawn: ["applyNpcDrained", "reviewNpcDrainedHistory"] },
    // The NPC sheet sets neither `drained` (the agent's block in parts/hazards.hbs) nor a weapon row's `aim`.
    { name: "NPC", sheet: SpycraftNpcSheet, neverDrawn: ["applyDrained", "reviewDrainedBuild", "takeAim"] },
    // The details part follows the item type (`_configureRenderParts`).
    {
      name: "item",
      sheet: SpycraftItemSheet,
      also: paths.filter(path => /templates\/item\/item-[^/]+\.hbs$/.test(path))
    },
    { name: "vehicle", sheet: SpycraftVehicleSheet }
  ];
}

/** The system templates a sheet draws: its parts, the partials they preload and every partial those call. */
function drawnTemplates(sheet, also = []) {
  const queue = [...Object.values(sheet.PARTS).flatMap(part => [part.template, ...(part.templates ?? [])]), ...also],
    drawn = new Set();
  while (queue.length) {
    const path = queue.pop();
    // Foundry's own templates, such as the tab strip, are not in this repository.
    if (drawn.has(path) || !paths.includes(path)) continue;
    drawn.add(path);
    queue.push(...templateCalls(sourceOf(path)).partials);
  }
  return drawn;
}

// A name another sheet registers does not make a button work on this one: Foundry looks an action up in the options
// of the sheet that was clicked, and the agent and NPC sheets share partials without sharing a class.
test("every action a template names is registered by the sheet or the applications that draw it", async () => {
  const missing = [],
    stale = [],
    onSheet = new Set();
  let seen = 0;
  for (const { name, sheet, also, neverDrawn = [] } of await documentSheets()) {
    const registered = sheetActions(sheet),
      named = new Set();
    const drawn = drawnTemplates(sheet, also);
    assert.ok(drawn.size > 1, `the ${name} sheet draws ${drawn.size} templates`);
    for (const path of drawn) {
      onSheet.add(path);
      for (const action of actionsNamedIn(path)) {
        seen += 1;
        named.add(action);
        if (!registered.has(action) && !FOUNDRY_ACTIONS.has(action) && !neverDrawn.includes(action))
          missing.push(`${name} sheet, ${path.slice(SYSTEM.length)}: ${action}`);
      }
    }
    for (const action of neverDrawn)
      if (!named.has(action) || registered.has(action)) stale.push(`${name} sheet: ${action}`);
  }
  assert.deepEqual(missing, [], "A button names an action its own sheet does not register.");
  assert.deepEqual(stale, [], "A listed exception is registered now, or no template names it any more.");

  // The rest belong to the browser, the consoles and the roll dialogs, which the applications register.
  const registered = registeredActions(join(ROOT, "module/apps"));
  const others = paths.filter(path => !onSheet.has(path));
  assert.ok(others.length > 20, `${others.length} application templates found`);
  for (const path of others)
    for (const action of actionsNamedIn(path)) {
      seen += 1;
      if (!registered.has(action) && !FOUNDRY_ACTIONS.has(action))
        missing.push(`${path.slice(SYSTEM.length)}: ${action}`);
    }
  assert.ok(seen > 400, `only ${seen} template actions found`);
  assert.deepEqual(missing, [], "A button names an action no application registers.");
});

test("the NPC sheet offers the agent's combat outcomes and registers each of them", () => {
  const buttons = readFileSync(join(ROOT, "templates/actor/parts/combat-outcome-buttons.hbs"), "utf8"),
    actions = [...buttons.matchAll(/data-action="([^"]+)"/g)].map(match => match[1]);
  assert.equal(actions.length, 8);
  for (const sheet of ["templates/actor/npc-sheet.hbs", "templates/actor/play/combat-outcomes.hbs"])
    assert.match(readFileSync(join(ROOT, sheet), "utf8"), /parts\/combat-outcome-buttons\.hbs/, sheet);
  const source = readFileSync(join(ROOT, "module/sheets/actor-sheet.mjs"), "utf8"),
    npc = source.slice(source.indexOf("class SpycraftNpcSheet"));
  for (const action of actions) assert.match(npc, new RegExp(`\\b${action}[,\\n]`), action);
});

// Most template lines are far too long to review, and reformatting them all at once would hide real changes. Until a
// file is reformatted, these limits stop the long lines from growing in number or in length. Lower them as files are
// reformatted (render the file before and after to prove the markup did not change).
const LONG_LINE_LIMITS = { over200: 436, over500: 79, over1000: 12, longest: 1542 };

test("template line lengths do not get worse", () => {
  const lengths = paths.flatMap(path => sourceOf(path).split("\n")).map(line => line.length);
  const count = limit => lengths.filter(length => length > limit).length;
  assert.ok(count(200) <= LONG_LINE_LIMITS.over200, `${count(200)} lines over 200 characters`);
  assert.ok(count(500) <= LONG_LINE_LIMITS.over500, `${count(500)} lines over 500 characters`);
  assert.ok(count(1000) <= LONG_LINE_LIMITS.over1000, `${count(1000)} lines over 1,000 characters`);
  assert.ok(Math.max(...lengths) <= LONG_LINE_LIMITS.longest, `longest line is ${Math.max(...lengths)} characters`);
});

test("limited uses share count-first markup, period, qualifiers and singular die cost", () => {
  const env = createEnvironment();
  const html = env.render(`${SYSTEM}actor/parts/use-counter.hbs`, {
    id: "fortunate",
    name: "Fortunate",
    remaining: 0,
    limit: 3,
    period: "session",
    cost: 1,
    qualifierKey: "SPYCRAFT.Uses.FortunateRule"
  });
  assert.match(html, /class="sc2-uses spent"/);
  assert.match(html, /aria-label="0 of 3 uses left"/);
  assert.ok(html.indexOf("sc2-uses") < html.indexOf("Fortunate"));
  assert.match(html, /per session/);
  assert.match(html, /1 action die/);
  assert.doesNotMatch(html, /1 action dice/);
  assert.match(html, /One use per Chance feat/);
  const scoped = env.render(`${SYSTEM}actor/parts/use-counter.hbs`, {
    name: "Scoped ability",
    hideCount: true,
    periodText: "Does not replenish"
  });
  assert.doesNotMatch(scoped, /class="sc2-uses/);
  assert.match(scoped, /Does not replenish/);
  for (const path of paths.filter(path => !path.endsWith("parts/use-counter.hbs")))
    assert.ok(!sourceOf(path).includes("{{remaining}}/{{limit}}"), `${path} duplicates the limited-use counter`);
});

test("spent contextual uses keep their action visible and disabled with the reset period", () => {
  const env = createEnvironment();
  const context = {
    isGM: true,
    system: {},
    fortunate: { id: "fortunate", name: "Fortunate", period: "session", remaining: 0, limit: 3 }
  };
  const html = env.render(`${SYSTEM}actor/play/combat-defense.hbs`, context, { root: context });
  assert.match(html, /<button\s+disabled[^>]*data-action="grantFortunate"/);
  assert.match(html, /No uses left this session/);
});

test("Your turn sits under the round tracker and attacks with the weapon in hand", () => {
  const env = createEnvironment();
  const context = {
    startedCharacterCombat: true,
    ownTurn: true,
    canEndTurn: true,
    endTurnPrimary: true,
    endTurnLabel: "End turn",
    turnHeading: "Your turn",
    roundActions: [{ index: 0, spent: false, tip: "" }],
    turnAttack: { id: "w1", label: "Attack: Pistol", ariaLabel: "Roll attack with Pistol +6", tip: [] },
    abilities: [{ key: "dex", label: "Dexterity", abbr: "DEX", mod: 2, value: 14 }]
  };
  const html = env.render(`${SYSTEM}actor/play/dashboard.hbs`, context, { root: context });
  const at = text => html.indexOf(text);
  assert.ok(at('class="round-tracker"') < at('class="quick-actions'), "the strip follows the round tracker");
  assert.ok(at('class="quick-actions') < at('class="ability-strip"'), "the strip comes before the attributes");
  assert.match(html, /<h3>Your turn<\/h3>/);
  assert.match(html, /data-action="rollAttack"\s+data-item-id="w1"[^>]*>Attack: Pistol</);
  assert.match(html, /sc2-primary-action sc2-action"\s+data-action="endTurn"/);
  context.turnUnable = true;
  context.turnHeading = "Unable to act";
  const down = env.render(`${SYSTEM}actor/play/dashboard.hbs`, context, { root: context });
  const strip = down.slice(down.indexOf('class="quick-actions'), down.indexOf('class="ability-strip"'));
  assert.match(strip, /Unable to act/);
  assert.match(strip, /data-action="endTurn"/);
  assert.doesNotMatch(
    strip,
    /data-action="(?:rollAttack|takeAim|takeTotalDefense|setMovementCondition|checkCombatMovement)"/
  );
});

test("Gear displays the weapon error and its recovery beside the attack", () => {
  const env = createEnvironment(),
    html = env.render("systems/spycraft2/templates/actor/agent-gear.hbs", {
      weapons: [
        {
          item: { id: "rifle", name: "Rifle", system: {} },
          attack: {},
          errorState: { label: "Jammed", reason: "Clear the jam first.", recovery: "Clear jam" }
        }
      ]
    });
  assert.match(html, /role="status"[^>]*>Jammed/);
  assert.match(html, /data-action="clearWeaponError"[^>]*>Clear jam/);
});

test("Gear heading draws its banner actions outside any summary, with Add custom Common Item for gear only", () => {
  const env = createEnvironment();
  const gearHtml = env.render("systems/spycraft2/templates/actor/parts/gear-heading.hbs", {
    title: "SPYCRAFT.Gear",
    collapsible: true,
    type: "gear",
    browse: "SPYCRAFT.Template.ActorAgentGear.BrowseGear",
    add: "SPYCRAFT.Template.ActorAgentGear.AddGear"
  });
  assert.doesNotMatch(gearHtml, /<summary|<h3/);
  const group = gearHtml.match(
    /<div class="controls gear-banner-actions" role="group"[^>]*data-expand-actions>([\s\S]*?)<\/div>/
  );
  assert.ok(group, "collapsible gear heading renders a labelled action group");
  assert.match(group[1], /data-action="browse"[^>]*data-type="gear"/);
  assert.match(group[1], /data-action="createItem"[^>]*data-type="gear"(?![^>]*data-common)/);
  assert.match(group[1], /data-action="createItem"[^>]*data-type="gear"[^>]*data-common="true"/);

  const weaponHtml = env.render("systems/spycraft2/templates/actor/parts/gear-heading.hbs", {
    title: "SPYCRAFT.Weapons",
    collapsible: true,
    type: "weapon",
    browse: "SPYCRAFT.Template.ActorAgentGear.BrowseWeapons",
    add: "SPYCRAFT.Template.ActorAgentGear.AddWeapon"
  });
  assert.doesNotMatch(weaponHtml, /data-common="true"/);

  const npcHtml = env.render("systems/spycraft2/templates/actor/parts/gear-heading.hbs", {
    title: "SPYCRAFT.Weapons",
    type: "weapon",
    browse: "SPYCRAFT.Template.ActorAgentGear.BrowseWeapons",
    add: "SPYCRAFT.Template.ActorAgentGear.AddWeapon"
  });
  assert.match(npcHtml, /<h3[^>]*>[^<]*<span class="controls">[\s\S]*data-action="browse"[\s\S]*<\/span>\s*<\/h3>/);
});

test("Gear tab sections with banner actions keep a plain-text summary and a heading beside it", () => {
  const text = readFileSync(join(ROOT, "templates/actor/agent-gear.hbs"), "utf8");
  const frames = text.split('<div class="gear-section-frame">').slice(1);
  assert.equal(frames.length, 4);
  for (const frame of frames) {
    assert.match(frame, /^\s*<h3 class="sc2-visually-hidden">\{\{localize "[^"]+"\}\}<\/h3>/);
    assert.match(frame, /<summary>\{\{localize "[^"]+"\}\}<\/summary>/);
  }
});

test("No template puts a control inside a summary (style guide 6.9)", () => {
  const dir = join(ROOT, "templates");
  const offenders = [];
  for (const file of readdirSync(dir, { recursive: true }).filter(name => String(name).endsWith(".hbs"))) {
    const text = readFileSync(join(dir, String(file)), "utf8");
    for (const summary of text.match(/<summary\b[\s\S]*?<\/summary>/g) ?? [])
      if (/<(button|input|select|textarea|a)\b/.test(summary)) offenders.push(`${file}: ${summary.slice(0, 80)}`);
  }
  assert.deepEqual(offenders, []);
});
