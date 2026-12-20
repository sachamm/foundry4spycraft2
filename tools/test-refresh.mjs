/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { enrich } from "../module/sheets/enrich.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { renderOpenSheet, readyRefreshActors } from "../module/services/refresh.mjs";
import { refreshUsagePeriodActors } from "../module/services/periods.mjs";
import { registerGCSettings } from "../module/apps/gc/state.mjs";
import { readFileSync } from "node:fs";

test("an open sheet is redrawn; a closed one is left alone and no sheet is built to find out", () => {
  let renders = 0;
  const sheet = rendered => ({ rendered, render: () => (renders += 1) });
  assert.equal(renderOpenSheet({ _sheet: sheet(true) }), true);
  assert.equal(renderOpenSheet({ _sheet: sheet(false) }), false);
  assert.equal(renders, 1);
  let built = 0;
  const lazy = {
    _sheet: null,
    get sheet() {
      built += 1;
      return sheet(false);
    }
  };
  assert.equal(renderOpenSheet(lazy), false);
  assert.equal(built, 0);
  // A document that keeps no `_sheet` (a test stub, or a different core) falls back to its sheet.
  assert.equal(renderOpenSheet({ sheet: sheet(true) }), true);
  assert.equal(renderOpenSheet({ sheet: { render: () => (renders += 1) } }), true);
  assert.equal(renders, 3);
  assert.equal(renderOpenSheet(null), false);
});

test("mission and campaign changes reset every actor; scene state and conflicts redraw only the console", () => {
  const prior = { game: globalThis.game, canvas: globalThis.canvas };
  const registered = {};
  const log = [];
  const actor = (name, rendered) => ({
    reset: () => log.push(`reset ${name}`),
    _sheet: { rendered, render: () => log.push(`render ${name}`) }
  });
  try {
    globalThis.canvas = undefined;
    globalThis.game = {
      settings: { register: (scope, key, config) => (registered[key] = config) },
      actors: [actor("open", true), actor("closed", false)],
      spycraft2: { gc: { console: { render: () => log.push("console") } } }
    };
    registerGCSettings();
    for (const key of ["mission", "campaign"]) {
      log.length = 0;
      registered[key].onChange();
      assert.deepEqual(log, ["reset open", "render open", "reset closed", "console"], key);
    }
    registered.mission.onChange({ active: true, qualities: [] });
    for (const qualities of [["subtle"], []]) {
      log.length = 0;
      registered.mission.onChange({ active: true, qualities });
      assert.deepEqual(log, ["reset open", "render open", "reset closed", "console"]);
      log.length = 0;
      registered.mission.onChange({ active: true, qualities });
      assert.deepEqual(log, ["console"]);
    }
    for (const key of ["sceneState", "conflicts"]) {
      log.length = 0;
      registered[key].onChange();
      assert.deepEqual(log, ["console"], key);
    }
  } finally {
    globalThis.game = prior.game;
    globalThis.canvas = prior.canvas;
  }
});

test("usage-period refresh resets every actor, redraws only open sheets and skips lazy closed sheets", () => {
  const prior = { game: globalThis.game, canvas: globalThis.canvas };
  const log = [];
  let built = 0;
  const lazy = {
    id: "lazy",
    uuid: "Actor.lazy",
    reset: () => log.push("reset lazy"),
    _sheet: null,
    get sheet() {
      built += 1;
      return { rendered: false, render: () => log.push("render lazy") };
    }
  };
  const open = {
    id: "open",
    uuid: "Actor.open",
    reset: () => log.push("reset open"),
    _sheet: { rendered: true, render: () => log.push("render open") }
  };
  const closed = {
    id: "closed",
    uuid: "Actor.closed",
    reset: () => log.push("reset closed"),
    _sheet: { rendered: false, render: () => log.push("render closed") }
  };
  try {
    globalThis.canvas = undefined;
    globalThis.game = { actors: [open, closed, lazy], scenes: [] };
    refreshUsagePeriodActors();
    assert.deepEqual(log, ["reset open", "render open", "reset closed", "reset lazy"]);
    assert.equal(built, 0);
  } finally {
    globalThis.game = prior.game;
    globalThis.canvas = prior.canvas;
  }
});

// W16 (#247): the sheet buttons no longer redraw their own sheet. A usage-period reset writes the usagePeriods world
// setting, whose onChange resets and redraws every open sheet on every client; resetting a damage track updates the
// actor, which redraws its sheet.
test("period and damage-track resets leave the redraw to the setting change and the actor update", () => {
  const sheet = readFileSync(new URL("../module/sheets/actor-sheet.mjs", import.meta.url), "utf8");
  for (const action of ["resetUsagePeriod(event, target)", "resetDamageTrack()"]) {
    const start = sheet.indexOf(`      ${action} {`);
    assert.notEqual(start, -1, action);
    const body = sheet.slice(start, sheet.indexOf("\n      },", start));
    assert.doesNotMatch(body, /render\(/, action);
  }
  const main = readFileSync(new URL("../spycraft2.mjs", import.meta.url), "utf8");
  for (const key of ["usagePeriods", "usagePeriodReview"]) {
    const start = main.indexOf(`game.settings.register("spycraft2", "${key}"`);
    assert.match(main.slice(start, main.indexOf("});", start)), /onChange: refreshUsagePeriodActors/, key);
  }
});

test("enrichment retains the editor receiver and reads fresh embedded content", async () => {
  const prior = globalThis.foundry;
  const implementation = {
    content: "first",
    async enrichHTML(html) {
      return html.includes("@Embed") ||
        html.includes("@UUID") ||
        html.includes("[[") ||
        html.includes("&#64;") ||
        html.includes("&#91;")
        ? this.content
        : this.content + html;
    }
  };
  try {
    globalThis.foundry = { applications: { ux: { TextEditor: { implementation } } } };
    const doc = { uuid: "Actor.a" };
    assert.equal(await enrich(" text", doc), "first text");
    assert.equal(await enrich(" text", doc, { links: false }), "first text");
    for (const dynamic of [
      "@Embed[JournalEntry.a]",
      "@UUID[Actor.a]",
      "Roll [[1d20]]",
      "&#64;Embed[JournalEntry.a]",
      "&#91;&#91;1d20]]"
    ]) {
      implementation.content = "first";
      assert.equal(await enrich(dynamic, doc), "first", dynamic);
      implementation.content = "second";
      assert.equal(await enrich(dynamic, doc), "second", dynamic);
    }
    // Custom enrichers (e.g. anchored text-node patterns) bypass the cache completely.
    const prevConfig = globalThis.CONFIG;
    try {
      globalThis.CONFIG = { TextEditor: { enrichers: [{ pattern: /^NPC:\s+(.+)$/g, enricher: () => null }] } };
      implementation.content = "first";
      assert.equal(await enrich("<p>NPC: Example</p>", doc), "first<p>NPC: Example</p>");
      implementation.content = "second";
      assert.equal(await enrich("<p>NPC: Example</p>", doc), "second<p>NPC: Example</p>");
    } finally {
      globalThis.CONFIG = prevConfig;
    }
  } finally {
    globalThis.foundry = prior;
  }
});

test("readyRefreshActors selects only agents with cross-document startup dependencies", () => {
  const idle = { uuid: "Actor.idle", type: "agent", system: {} };
  const npc = { uuid: "Actor.npc", type: "npc", system: { fortuneTeammateIds: ["Actor.x"] } };
  const fighter = { uuid: "Actor.fighter", type: "agent", system: {} };
  const driver = { uuid: "Actor.driver", type: "agent", system: {} };
  const vehicle = { uuid: "Actor.veh", type: "vehicle", system: { driver: "Actor.driver" } };
  const teammate = { uuid: "Actor.team", type: "agent", system: { fortuneTeammateIds: ["Actor.idle"] } };
  const companion = { uuid: "Actor.comp", type: "agent", system: { companionOf: { ownerUuid: "Actor.idle" } } };
  const stance = { uuid: "Actor.stance", type: "agent", system: { combatStance: { combatId: "c1" } } };
  const pool = {
    uuid: "Actor.pool",
    type: "agent",
    system: { bonusActionDice: { b1: { messageUuid: "ChatMessage.1" } } }
  };
  const actors = [idle, npc, fighter, driver, vehicle, teammate, companion, stance, pool];
  const selected = readyRefreshActors({
    actors,
    worldActors: actors,
    combats: [{ combatants: [{ actor: fighter }] }]
  });
  assert.deepEqual(
    selected.map(a => a.uuid),
    ["Actor.fighter", "Actor.driver", "Actor.team", "Actor.comp", "Actor.stance", "Actor.pool"]
  );
});
