import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

globalThis.foundry = { utils: { escapeHTML } };
globalThis.game = { i18n: { localize: String }, settings: { get: () => null } };
const { requestText, requestButtons } = await import("../module/apps/gc/request-check.mjs");

test("a check request names who is asked and offers each owner their own agent's roll", () => {
  assert.equal(requestText({ skillName: "Notice", names: ["Ana", "Ben"] }), "The GC asks Ana, Ben for a Notice check.");
  assert.equal(
    requestText({ skillName: "Notice", names: ["Ana"], note: "the guard's face" }),
    "The GC asks Ana for a Notice check: the guard's face"
  );
  const actors = {
    a: { uuid: "a", name: "Ana", type: "agent", isOwner: true },
    b: { uuid: "b", name: "Ben", type: "agent", isOwner: false }
  };
  const buttons = requestButtons({ skillName: "Notice", actorUuids: ["a", "b", "gone"] }, uuid => actors[uuid]);
  assert.deepEqual(
    buttons.map(b => b.label),
    ["Roll Notice: Ana"]
  );
});

test("a team check is rolled by the highest or the lowest bonus, ties left to the team (p.91)", async () => {
  const { teamCheckRollers, teamRequestText } = await import("../module/apps/gc/request-check.mjs");
  const members = [
    { uuid: "a", name: "Ana", bonus: 9 },
    { uuid: "b", name: "Ben", bonus: 3 },
    { uuid: "c", name: "Cy", bonus: 9 },
    { uuid: "d", name: "Dee", bonus: NaN }
  ];
  assert.deepEqual(
    teamCheckRollers(members, "highest").map(member => member.name),
    ["Ana", "Cy"]
  );
  assert.deepEqual(
    teamCheckRollers(members, "lowest").map(member => member.name),
    ["Ben"]
  );
  assert.deepEqual(teamCheckRollers([], "highest"), []);
  assert.match(
    teamRequestText({ skillName: "Notice", names: ["Ana", "Cy"], mode: "highest" }),
    /Ana or Cy rolls for the team, with the highest bonus/
  );
});
