/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Mission readiness and Gear (docs/design/player-experience.md §5, workstream P3 of #531). */
import test from "node:test";
import assert from "node:assert/strict";

import { POOL_ORDER } from "../module/rules/gear-readiness.mjs";
import {
  activeMission,
  briefingPage,
  caliberRoseInScene,
  missionContext,
  openBriefing,
  watchMissionContext
} from "../module/apps/mission-context.mjs";
import {
  forgetGearCatalog,
  loadGearCatalog,
  packLoadout,
  returnGearItem,
  returnIssued,
  returnIssuedLabel,
  suggestionPreview,
  undoGearAction,
  GEAR_DONE
} from "../module/apps/gear-loadouts.mjs";
import { gearReadinessContext, gearRowStatus } from "../module/sheets/gear-readiness-context.mjs";
import { createEnvironment, SYSTEM_PATH } from "./lib/hbs-harness.mjs";

const NAMES = {
  W: "Weapons",
  S: "Security",
  V: "Vehicles",
  E: "Electronics",
  G: "Gadgets",
  T: "Tradecraft",
  R: "Resources",
  CHA: "Charisma"
};
const pools = values =>
  Object.fromEntries(
    POOL_ORDER.map(key => {
      const [spent, available] = values[key] ?? [0, 0];
      return [key, { spent, available, remaining: available - spent }];
    })
  );
const gear = (id, name, system = {}, type = "gear") => ({ id, name, type, system: { caliber: 1, ...system } });
const withGlobals = async (values, work) => {
  const before = Object.fromEntries(Object.keys(values).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, values);
  try {
    return await work();
  } finally {
    Object.assign(globalThis, before);
  }
};

function agent(items, { flags = {}, system = {} } = {}) {
  let made = 0;
  const actor = {
    uuid: "Actor.a",
    name: "Luc",
    type: "agent",
    isOwner: true,
    flags: { spycraft2: flags },
    system: { missionCaliber: 2, gearPicks: pools({ W: [0, 2], E: [0, 2] }), ...system },
    calls: [],
    async createEmbeddedDocuments(type, data, options) {
      this.calls.push(["create", data.length, options]);
      const fresh = data.map(entry => ({ ...structuredClone(entry), id: entry._id ?? `new${++made}` }));
      for (const item of fresh) wrap(item);
      this.items.push(...fresh);
      return fresh;
    },
    async deleteEmbeddedDocuments(type, ids, options) {
      this.calls.push(["delete", ids.length, options]);
      for (const id of ids)
        this.items.splice(
          this.items.findIndex(item => item.id === id),
          1
        );
    },
    async update(patch) {
      this.calls.push(["update", patch]);
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split(".");
        let at = this;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        const last = keys.at(-1);
        if (last.startsWith("-=")) delete at[last.slice(2)];
        else at[last] = value;
      }
    }
  };
  const wrap = item => {
    item.toObject = () => {
      const { toObject: _drop, ...rest } = item;
      return { ...structuredClone(rest), _id: item.id };
    };
    return item;
  };
  actor.items = items.map(wrap);
  actor.items.get = id => actor.items.find(item => item.id === id);
  actor.items.has = id => actor.items.some(item => item.id === id);
  return actor;
}

test("Return issued and its Undo restore the same items under the same ids", async () => {
  const actor = agent([
    gear("a", "Rifle", { pick: "W" }, "weapon"),
    gear("b", "Bug", { pick: "E", gearCategory: "E" }),
    gear("c", "Own pistol", { possessionSource: "wealth" }, "weapon")
  ]);
  await withGlobals({ ui: { notifications: { info() {}, warn() {} } }, game: { user: { id: "p1" } } }, async () => {
    assert.equal(returnIssuedLabel(actor), "Return 2 issued items (1 personal kept)");
    const undo = await returnIssued(actor);
    assert.deepEqual(
      actor.items.map(item => item.id),
      ["c"]
    );
    assert.equal(undo.label, "Undo returning 2 items");
    assert.equal(actor.calls[0][2].spycraft2GearAction, true, "the sheet knows the write is its own");
    await undoGearAction(actor, undo);
    assert.deepEqual(actor.items.map(item => item.id).sort(), ["a", "b", "c"]);
    assert.equal(actor.calls.at(-1)[2].keepId, true);
    assert.equal(returnIssuedLabel(agent([gear("c", "Own", { possessionSource: "wealth" })])), null);
  });
});

test("returning an item with a request clears a waiting one and offers no Undo", async () => {
  const actor = agent([gear("a", "Radio", { pick: "E", gearCategory: "E" })], {
    flags: { gearApprovalRequests: { a: { status: "pending", requestId: "r1" } } }
  });
  await withGlobals({ ui: { notifications: { info() {}, warn() {} } }, game: { user: { id: "p1" } } }, async () => {
    assert.equal(await returnIssued(actor), GEAR_DONE);
    assert.equal(actor.items.length, 0);
    assert.deepEqual(actor.flags.spycraft2.gearApprovalRequests, {});
  });
});

test("a return reads the item inside the lock, so an approval that landed first keeps it", async () => {
  const actor = agent([
    gear("a", "Radio", { pick: "E", gearCategory: "E" }),
    gear("b", "Rope", { pick: "T", gearCategory: "T" })
  ]);
  // The GC's approval of the Radio lands while the return waits for the lock.
  const run = async (actors, work) => {
    actor.items.get("a").system.possessionApproved = true;
    return work();
  };
  await withGlobals(
    {
      ui: { notifications: { info() {}, warn() {} } },
      game: { ready: true, user: { id: "p1" }, spycraft2: { resourceLocks: { run } } }
    },
    async () => {
      assert.equal(await returnGearItem(actor, "a"), false);
      await returnIssued(actor);
      assert.deepEqual(
        actor.items.map(item => item.id),
        ["a"]
      );
    }
  );
});

test("Undo of a pack takes a request made for a packed item with it", async () => {
  const actor = agent([gear("a", "Radio", { pick: "E", gearCategory: "E" })], {
    flags: { gearApprovalRequests: { a: { status: "pending", requestId: "r1" } } }
  });
  await withGlobals({ ui: { notifications: { info() {}, warn() {} } }, game: { user: { id: "p1" } } }, async () => {
    assert.equal(await undoGearAction(actor, { kind: "pack", ids: ["a"] }), true);
    assert.equal(actor.items.length, 0);
    assert.deepEqual(actor.flags.spycraft2.gearApprovalRequests, {});
    // A declined request is the GC's record: the item goes, the decision stays.
    actor.items.push(gear("b", "Rope", { pick: "T", gearCategory: "T" }));
    actor.flags.spycraft2.gearApprovalRequests = { b: { status: "denied", requestId: "r2" } };
    assert.equal(await undoGearAction(actor, { kind: "pack", ids: ["b"] }), true);
    assert.equal(actor.items.length, 0);
    assert.equal(actor.flags.spycraft2.gearApprovalRequests.b.status, "denied");
  });
});

test("packing a compatible loadout takes no prompt; its Undo removes only what it added", async () => {
  const record = {
    name: "Kit",
    items: [gear(undefined, "Rifle", { pick: "W" }, "weapon"), gear(undefined, "Bug", { pick: "E", gearCategory: "E" })]
  };
  const actor = agent([gear("mine", "Rifle", { pick: "W" }, "weapon")], { flags: { gearLoadouts: { kit: record } } });
  await withGlobals(
    {
      ui: { notifications: { info() {}, warn() {} } },
      game: { user: { id: "p1" } },
      CONFIG: { SPYCRAFT: { gearPicks: NAMES } }
    },
    async () => {
      const undo = await packLoadout(actor, "kit");
      assert.deepEqual(
        actor.items.map(item => item.name),
        ["Rifle", "Bug"]
      );
      assert.equal(undo.label, "Undo packing 1 item");
      // A pin toggled or another item added since stays: Undo removes only the packed item.
      actor.items.push({ id: "later", name: "Later", type: "gear", system: {} });
      await undoGearAction(actor, undo);
      assert.deepEqual(
        actor.items.map(item => item.id),
        ["mine", "later"]
      );
      assert.equal(await packLoadout(actor, "missing"), false);
    }
  );
});

test("a pack is written inside the character's lock, and a pack from another window first stops it", async () => {
  const record = { name: "Kit", items: [gear(undefined, "Bug", { pick: "E", gearCategory: "E" })] };
  const actor = agent([], { flags: { gearLoadouts: { kit: record } } });
  const warned = [];
  let locked = 0;
  // The other window's pack lands while this one waits for the lock.
  const run = async (actors, work) => {
    locked++;
    assert.deepEqual(actors, [actor]);
    if (locked === 1) actor.items.push(gear("theirs", "Bug", { pick: "E", gearCategory: "E" }));
    return work();
  };
  await withGlobals(
    {
      ui: { notifications: { info() {}, warn: text => warned.push(text) } },
      game: { ready: true, user: { id: "p1" }, spycraft2: { resourceLocks: { run } } },
      CONFIG: { SPYCRAFT: { gearPicks: NAMES } }
    },
    async () => {
      assert.equal(await packLoadout(actor, "kit"), null);
      assert.deepEqual(
        actor.items.map(item => item.id),
        ["theirs"]
      );
      assert.equal(locked, 1);
      assert.match(warned.join(" "), /gear changed in the meantime/);
    }
  );
});

test("the gear catalog is read once and survives a pack that cannot be read", async () => {
  forgetGearCatalog();
  let reads = 0;
  const packs = {
    get: id =>
      id === "spycraft2.weapons"
        ? { getIndex: async () => (reads++, [{ uuid: "c1", name: "Pistol", type: "weapon", system: { caliber: 1 } }]) }
        : null
  };
  assert.equal((await loadGearCatalog({ packs })).length, 1);
  assert.equal((await loadGearCatalog({ packs })).length, 1);
  assert.equal(reads, 1);
  forgetGearCatalog();
});

test("a row says what it is, what is wrong with it, and offers the viewer only their own actions", () => {
  const actor = { system: { missionCaliber: 1, gearPicks: pools({ W: [2, 1] }) } };
  const base = {
    pools: actor.system.gearPicks,
    requests: {},
    allowance: 1,
    gm: false,
    approver: false,
    owner: true,
    editMode: false
  };
  const over = gearRowStatus(actor, gear("a", "Cannon", { pick: "W", caliber: 3 }, "weapon"), base);
  assert.deepEqual(over.tags, ["Caliber III", "W pick"]);
  assert.deepEqual(over.badges, ["Over Caliber", "Over budget"]);
  assert.deepEqual(
    over.actions.map(action => action.action),
    ["returnGearItem"]
  );
  // An observer sees the state and no controls.
  assert.deepEqual(
    gearRowStatus(actor, gear("a", "Cannon", { pick: "W", caliber: 3 }, "weapon"), { ...base, owner: false }).actions,
    []
  );
  const own = gear("b", "GPS", { possessionSource: "gcGrant" });
  assert.deepEqual(
    gearRowStatus(actor, own, base).actions.map(action => [action.action, action.label]),
    [["requestItemPossession", "Request approval"]]
  );
  const waiting = { ...base, requests: { b: { status: "pending", requestId: "r9" } } };
  assert.deepEqual(
    gearRowStatus(actor, own, waiting).actions.map(action => action.action),
    ["withdrawPossession"]
  );
  assert.deepEqual(
    gearRowStatus(actor, own, { ...waiting, gm: true }).actions.map(action => [action.decision, action.requestId]),
    [
      ["approve", "r9"],
      ["decline", "r9"]
    ]
  );
  const refused = { ...base, requests: { b: { status: "denied" } } };
  assert.equal(gearRowStatus(actor, own, refused).note, "Declined by the GC");
  assert.deepEqual(gearRowStatus(actor, own, refused).actions, [], "the player cannot reopen it");
  assert.deepEqual(
    gearRowStatus(actor, own, { ...refused, gm: true }).actions.map(action => action.action),
    ["reopenPossession"]
  );
  const granted = gear("c", "Radio", { pick: "E", possessionApproved: true });
  const row = gearRowStatus({ system: { gearPicks: pools({ E: [1, 1] }) } }, granted, {
    ...base,
    pools: pools({ E: [1, 1] })
  });
  assert.equal(row.actions[0].label, "Make personal · refund 1 E pick (0 → 1 left)");
});

test("the Gear tab's header renders pools, the mission line, the Briefing link and one primary action at most", async () => {
  const pages = [page("briefing", { shown: ["p1"] })];
  const w = world({ pages, sceneState: { scene: "s1", caliberRoseInScene: 2 } });
  const actor = agent([gear("a", "Cannon", { pick: "W", caliber: 3 }, "weapon")], {
    system: {
      affiliationType: "freelance",
      gearPicks: pools({ W: [3, 2], E: [0, 1] }),
      commonItems: { used: 1, count: 12 },
      reserveUsed: 0,
      reserveCapacity: 2
    }
  });
  const sheet = { actor, isEditable: true, id: "sheet1", _gearUndo: { label: "Undo packing 3 items" } };
  const rows = { weapons: [{ item: actor.items[0], attack: {} }], armor: [], gear: [], vehicles: [] };
  const catalog = async () => [{ uuid: "c4", name: "Bug", type: "gear", system: { caliber: 1, gearCategory: "E" } }];
  await withGlobals({ ...w.globals, CONFIG: { SPYCRAFT: { gearPicks: NAMES } } }, async () => {
    const context = { ...rows, editMode: false, chaPickOwed: false };
    Object.assign(context, await gearReadinessContext(sheet, context, { catalog }));
    assert.equal(context.pickPools.length, 8);
    assert.equal(context.pickPools[0].overText, "over by 1");
    assert.equal(context.gearSuggestion.primary, false, "gear is already packed, so Pack suggested does not lead");
    assert.equal(context.gearReserves.finalize, true);
    const html = createEnvironment().render(`${SYSTEM_PATH}templates/actor/agent-gear.hbs`, {
      ...context,
      tab: { cssClass: "active" },
      tips: {},
      system: actor.system
    });
    assert.match(html, /Operation Paper Kite<\/b> · <span class="sc2-mission-caliber">Caliber II<\/span>/);
    assert.match(html, /Caliber rose — gear swap allowed/);
    assert.match(html, /data-action="openBriefing"/);
    assert.match(html, /data-action="undoGear">Undo packing 3 items/);
    assert.match(html, /<b>W<\/b> Weapons 3\/2 <span class="sc2-over-note" id="sheet1-over-W">/);
    assert.match(html, /aria-describedby="sheet1-over-W"/);
    assert.match(html, /Common Items 1\/12/);
    assert.match(html, /Reserve capacity 0\/2/);
    assert.match(html, /data-action="allocateMissionReserves"[^>]*>Finalize Intel Phase reserves/);
    assert.match(html, /data-action="packSuggested" aria-describedby="sheet1-suggested">Pack suggested/);
    assert.match(html, /Bug · uses E 1/);
    assert.match(html, /Over Caliber/);
    assert.match(html, /data-action="returnGearItem"/);
    // No heading inside a summary, and no primary action on a weapon row (style guide 6.9, 7.1).
    assert.doesNotMatch(html, /<summary><h3/);
    assert.equal((html.match(/sc2-primary-action/g) ?? []).length, 0);
    assert.doesNotMatch(html, /Secret title/);
    // With nothing packed, Pack suggested is the bar's one primary action; Charisma's own step takes it over.
    actor.items.length = 0;
    const fresh = { weapons: [], armor: [], gear: [], vehicles: [], editMode: false, chaPickOwed: false };
    Object.assign(fresh, await gearReadinessContext(sheet, fresh, { catalog }));
    assert.equal(fresh.gearSuggestion.primary, true);
    const owed = { weapons: [], armor: [], gear: [], vehicles: [], editMode: false, chaPickOwed: true };
    Object.assign(owed, await gearReadinessContext(sheet, owed, { catalog }));
    assert.equal(owed.gearSuggestion.primary, false);
    // Hidden from the player again: the link is gone from the next draw.
    pages[0].shown = [];
    const hidden = { weapons: [], armor: [], gear: [], vehicles: [], editMode: false };
    Object.assign(hidden, await gearReadinessContext(sheet, hidden, { catalog }));
    const again = createEnvironment().render(`${SYSTEM_PATH}templates/actor/agent-gear.hbs`, {
      ...hidden,
      tab: {},
      tips: {},
      system: actor.system
    });
    assert.doesNotMatch(again, /openBriefing/);
    const strip = createEnvironment().render(`${SYSTEM_PATH}templates/actor/play/dashboard.hbs`, {
      missionGear: hidden.missionGear
    });
    assert.doesNotMatch(strip, /sc2-mission-strip/, "the Play strip is hidden when nothing is shared");
  });
});

test("the Pack suggested preview names what it adds and what it costs", () => {
  const catalog = [
    { uuid: "c1", name: "Alpha pistol", type: "weapon", system: { caliber: 1, proficiency: "handgun" } },
    { uuid: "c2", name: "Beta rifle", type: "weapon", system: { caliber: 2, proficiency: "rifle" } },
    { uuid: "c4", name: "Bug", type: "gear", system: { caliber: 1, gearCategory: "E" } }
  ];
  const system = {
    missionCaliber: 2,
    affiliationType: "faction",
    gearPicks: pools({ W: [0, 2], E: [0, 1], S: [1, 1] }),
    proficiencies: { handgun: { proficient: true } }
  };
  const preview = suggestionPreview({ system, items: [] }, catalog);
  assert.equal(preview.count, 3);
  assert.match(preview.line, /Alpha pistol, Beta rifle, Bug · uses W 2 · E 1/);
  assert.equal(suggestionPreview({ system: { ...system, gearPicks: pools({}) }, items: [] }, catalog), null);
}); /* ------------------------------------------------------------------ */
/* Mission context and the Briefing link                               */
/* ------------------------------------------------------------------ */

function world({ mission = {}, sceneState = {}, usagePeriods = { scene: "s1" }, pages = [] } = {}) {
  const opened = [];
  const journal = {
    id: "j1",
    name: "Operation Paper Kite",
    pages,
    sheet: { render: options => void opened.push(options) }
  };
  const settings = {
    mission: { state: "active", missionId: "j1", caliber: 2, recordId: "r1", storyScenes: {}, ...mission },
    sceneState,
    usagePeriods
  };
  const hooks = new Map();
  let next = 0;
  return {
    opened,
    journal,
    settings,
    hooks,
    fire: (name, ...args) => [...(hooks.get(name) ?? new Map()).values()].forEach(fn => fn(...args)),
    globals: {
      game: {
        user: { id: "p1", isGM: false },
        settings: { get: (_scope, key) => settings[key] },
        journal: { get: id => (id === "j1" ? journal : null) }
      },
      ui: { notifications: { warn() {}, info() {} } },
      Hooks: {
        on: (name, fn) => {
          const id = ++next;
          if (!hooks.has(name)) hooks.set(name, new Map());
          hooks.get(name).set(id, fn);
          return id;
        },
        off: (name, id) => hooks.get(name)?.delete(id)
      }
    }
  };
}
const page = (id, { type = "text", sort = 0, shown = [] } = {}) => ({
  id,
  type,
  sort,
  name: `Secret title ${id}`,
  shown,
  testUserPermission(user, level) {
    return level === "OBSERVER" && this.shown.includes(user.id);
  }
});

test("the Briefing link exists only for pages this user may read, and never for the Mission summary", async () => {
  const pages = [
    page("summary", { type: "mission", sort: 0, shown: ["p1"] }),
    page("handout", { sort: 2, shown: ["p1"] }),
    page("briefing", { sort: 5, shown: [] }),
    page("other", { sort: 1, shown: ["p2"] })
  ];
  const w = world({ pages, mission: { storyScenes: { i: { kind: "intel", notesPageId: "briefing" } } } });
  await withGlobals(w.globals, async () => {
    assert.equal(activeMission().name, "Operation Paper Kite");
    // The Briefing is not shown to this player: the first page they may read is offered instead.
    assert.equal(briefingPage().page.id, "handout");
    pages[2].shown = ["p1"];
    assert.equal(briefingPage().page.id, "briefing", "the Intel Phase's Briefing leads once it is shown");
    openBriefing();
    assert.deepEqual(w.opened, [{ force: true, pageId: "briefing" }]);
    const context = missionContext();
    assert.equal(context.briefing, true);
    assert.equal(context.caliberLabel, "Caliber II");
    assert.match(context.cue, /^Caliber II: mission gear up to Caliber II is available/);
    assert.doesNotMatch(JSON.stringify(context), /Secret title/, "no page title reaches the sheet");
    // Everything hidden again: no link, and a stale button opens nothing.
    for (const each of pages) each.shown = [];
    assert.equal(briefingPage(), null);
    assert.equal(missionContext().briefing, false);
    assert.equal(openBriefing(), false);
    assert.equal(w.opened.length, 1);
    // Only the summary shown (it never should be): still no link.
    pages[0].shown = ["p1"];
    assert.equal(briefingPage(), null);
  });
});

test("between missions there is no mission line; the Caliber-rose mark lasts only for its scene and Caliber", async () => {
  const w = world({ sceneState: { scene: "s1", caliberRoseInScene: 2 } });
  await withGlobals(w.globals, async () => {
    assert.equal(caliberRoseInScene(), 2);
    assert.equal(missionContext().rose, true);
    w.settings.usagePeriods = { scene: "s2" };
    assert.equal(caliberRoseInScene(), 0, "the next story scene clears it");
    w.settings.usagePeriods = { scene: "s1" };
    w.settings.mission.caliber = 1;
    assert.equal(caliberRoseInScene(), 0, "an Undo that puts the Caliber back clears it");
    w.settings.mission.state = "ended";
    assert.equal(activeMission(), null);
    assert.equal(missionContext(), null);
    w.settings.mission = { active: true, ended: false, caliber: 3, name: "Old record" };
    assert.equal(activeMission().name, "Old record", "a record from before `state` reads by its flags");
  });
});

test("an open sheet hears a page shown and hidden, and stops listening when it closes", async () => {
  const pages = [page("briefing", { shown: [] })];
  const w = world({ pages });
  await withGlobals(w.globals, async () => {
    const reasons = [];
    const stop = watchMissionContext(reason => reasons.push(reason));
    w.fire("updateJournalEntryPage", pages[0]);
    assert.deepEqual(reasons, [], "a change this user cannot see redraws nothing");
    pages[0].shown = ["p1"];
    w.fire("updateJournalEntryPage", pages[0]);
    assert.deepEqual(reasons, ["briefing"]);
    pages[0].shown = [];
    w.fire("updateJournalEntryPage", pages[0]);
    assert.deepEqual(reasons, ["briefing", "briefing"], "revoked at once");
    w.settings.mission.caliber = 3;
    w.fire("updateSetting", { key: "spycraft2.mission" });
    w.fire("updateSetting", { key: "core.other" });
    assert.deepEqual(reasons.slice(2), ["caliber"]);
    for (const name of [
      "createJournalEntryPage",
      "updateJournalEntry",
      "updateJournalEntryPage",
      "deleteJournalEntry",
      "deleteJournalEntryPage",
      "updateSetting"
    ])
      assert.equal(w.hooks.get(name).size, 1, name);
    stop();
    assert.ok(
      [...w.hooks.values()].every(map => map.size === 0),
      "every hook is removed"
    );
  });
});
