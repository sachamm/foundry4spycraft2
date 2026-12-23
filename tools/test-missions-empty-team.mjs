/**
 * A mission started with no team ticked has nobody on it, in every place that reads who took part once it has ended
 * (issue #637): Wrap-up, the XP report card, the standing award, File and the lists of who still owes a settlement.
 * The real view, card and readers run here against a small world.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { defaultMissionRecord } from "../module/apps/gc/missions/record.mjs";

/** A collection as Foundry's: `get` by id, and iterating gives the documents. */
class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
const agent = (id, name, more = {}) => ({
  id,
  uuid: `Actor.${id}`,
  name,
  type: "agent",
  hasPlayerOwner: true,
  isOwner: true,
  flags: {},
  system: { level: 3, reputation: 4, missionXPRewards: {}, actionDieAwards: {}, ...more }
});
const actors = new Collection([
  ["kestrel", agent("kestrel", "Kestrel")],
  ["gannet", agent("gannet", "Gannet")]
]);

const answers = [];
const world = installFoundry({
  user: { isGM: true, id: "gc" },
  actors,
  dialog: () => answers.shift() ?? null,
  settings: { mission: {}, campaign: { qualities: [] }, usagePeriods: { mission: "p8" }, sceneState: {} }
});
foundry.applications.sidebar = {
  AbstractSidebarTab: class {
    render() {
      return this;
    }
  }
};
foundry.applications.api.ApplicationV2 = class {
  render() {
    return this;
  }
};
foundry.applications.api.HandlebarsApplicationMixin = Base => Base;
foundry.utils.getProperty = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
game.journal = new Collection();

await import("../module/apps/gc/missions/console/wrapup/view.mjs");
const { consoleView } = await import("../module/apps/gc/missions/console/registry.mjs");
const { postXPReportCard, settleFromCard } = await import("../module/apps/gc/missions/console/wrapup/report-card.mjs");
const { owedMissions, standingOf } = await import("../module/apps/gc/missions/console/wrapup/settle.mjs");
const { missionRecordOf } = await import("../module/apps/gc/missions/access.mjs");
const { getMission } = await import("../module/apps/gc/state.mjs");
const { awardStanding } = await import("../module/apps/gc/mission.mjs");

/** Put an ended mission, already reported, in the setting and its journal. */
function ended(team, change = {}) {
  const record = {
    ...defaultMissionRecord(),
    name: "Cold Lantern",
    state: "ended",
    active: false,
    ended: true,
    caliber: 2,
    threatLevel: 2,
    periodKey: "p7",
    startedAt: 1,
    reportPosted: true,
    settlementFigures: { baseXP: 500, threatLevel: 2, triumph: false },
    qualitiesAtEnd: [],
    team,
    ...change
  };
  world.settings.mission = { ...record, missionId: "j1", rev: 1, pending: null };
  game.journal.set("j1", {
    id: "j1",
    name: "Cold Lantern",
    pages: [],
    flags: { spycraft2: { mission: record } }
  });
  world.messages.length = 0;
  world.notices.length = 0;
  world.dialogs.length = 0;
  return getMission();
}
const wrapup = (setting = "ended") => consoleView("wrapup").prepare({ record: getMission(), setting, primary: null });
const stepOf = (model, id) => model.steps.find(step => step.id === id);
const ids = list => list.map(entry => entry.id);

test("no team ticked: Wrap-up, the report card, File's standing and the owed list all read nobody", async () => {
  ended([]);
  const record = missionRecordOf(game.journal.get("j1")),
    standing = standingOf(record);
  assert.deepEqual(ids([...standing.settled, ...standing.owed, ...standing.waived]), []);

  // Wrap-up lists the same agents File and the owed lists read: none.
  const model = wrapup();
  assert.deepEqual(ids(stepOf(model, "settle").agents), []);
  assert.equal(stepOf(model, "standing").state, "no agents on the team");

  // The card offers a Settle button to nobody, so no press can be refused as "not on this mission".
  await postXPReportCard();
  const card = world.messages.at(-1);
  assert.deepEqual(card.flags.spycraft2.missionReport.agents, []);
  assert.equal(card.content.includes("data-sc2-settle"), false);
  assert.equal(card.content.includes("Kestrel"), false);

  // The standing award pays the same team: its dialog lists nobody, and confirming it pays nobody.
  answers.push({ currency: "reputation" });
  await awardStanding();
  const dialog = world.dialogs.at(-1).options.content;
  assert.ok(dialog.includes("No agents are on the team."));
  assert.equal(dialog.includes("Kestrel"), false);
  assert.equal(answers.length, 0);
  assert.deepEqual(getMission().standingPaid ?? {}, {});
  assert.deepEqual(world.notices.at(-1), {
    level: "info",
    message: "No agents are on the team, so no standing was paid."
  });
  assert.equal(actors.get("kestrel").system.reputation, 4);

  // Filed, it leaves nobody owing: the same reading before and after File.
  ended([], { state: "filed", ended: false });
  assert.deepEqual(owedMissions(), []);
  assert.deepEqual(ids(stepOf(wrapup("filed"), "settle").agents), []);
});

test("no team ticked: Wrap-up says so and offers Mission details at the team", () => {
  ended([]);
  const settle = stepOf(wrapup(), "settle");
  assert.deepEqual(settle.note, {
    text: "No team ticked: nobody settles XP or is paid standing until you tick one.",
    buttons: [
      {
        action: "editDetails",
        label: "Edit details…",
        label2: "Edit details: team",
        cls: "",
        key: "j1",
        field: "team"
      }
    ]
  });
  // A ticked team has the list instead.
  ended(["kestrel"]);
  assert.equal(stepOf(wrapup(), "settle").note, null);
});

test("a ticked team: every reader lists the same agents, and each card button is one its press accepts", async () => {
  ended(["kestrel"]);
  const record = missionRecordOf(game.journal.get("j1"));
  assert.deepEqual(ids(standingOf(record).owed), ["kestrel"]);
  assert.deepEqual(ids(stepOf(wrapup(), "settle").agents), ["kestrel"]);
  await postXPReportCard();
  const card = world.messages.at(-1);
  assert.deepEqual(card.flags.spycraft2.missionReport.agents, [{ id: "kestrel" }]);
  assert.equal((card.content.match(/data-sc2-settle=/g) ?? []).length, 1);
  // Gannet, a player's agent who was not ticked, is refused; nothing was offered to them.
  await settleFromCard("gannet", { journalId: "j1", periodKey: "p7" });
  assert.deepEqual(
    world.notices.map(notice => notice.message),
    ["That agent was not on this mission."]
  );
});

test("with no mission started, the table's team is still every player's agent", async () => {
  const { teamActors, missionTeam } = await import("../module/apps/gc/state.mjs");
  assert.deepEqual(ids(teamActors({ team: [] })), ["kestrel", "gannet"]);
  assert.deepEqual(ids(missionTeam({ team: [] })), []);
  assert.deepEqual(ids(missionTeam({ team: ["gannet", "gone"] })), ["gannet"]);
});
