import test from "node:test";
import assert from "node:assert/strict";
import { treatAsFiledChanges, treatAsFiledLine } from "../module/apps/gc/missions/treat-as-filed-core.mjs";

/* "Treat as a filed mission…" (plan 4.5, migration step 6): the operation's changes and the question's line. */

const journal = (id, name, playedOrder, more = {}) => ({
  id,
  name,
  deleted: false,
  createdTime: more.createdTime ?? 0,
  record: playedOrder == null ? { state: "planned" } : { playedOrder, legacy: Boolean(more.legacy), date: more.date }
});
/** Two old records (undated, made at 10 and 30), then Paper Moon played third; Salt Line still Planned. */
const sample = () => [
  journal("old1", "Harbour job", 1, { legacy: true, createdTime: 10 }),
  journal("old2", "Night train", 2, { legacy: true, createdTime: 30 }),
  journal("pm", "Paper Moon", 3, { createdTime: 50 }),
  journal("sl", "Salt Line", null)
];
const current = (target, journals = sample()) => ({
  target,
  journals,
  seasons: { s1: { name: "Season 1", sort: 0 }, s2: { name: "Season 2", sort: 1 } },
  campaign: { seasonId: "s2" }
});

test("an undated entry is placed among the old records by when it was made, and the rest move down one", () => {
  const changes = treatAsFiledChanges(current({ id: "note", name: "Cold Lantern", createdTime: 20 }), {
    recordId: "rec1"
  });
  const given = changes.journals.note;
  assert.equal(given.give, true);
  assert.deepEqual(
    [given.record.state, given.record.legacy, given.record.playedOrder, given.record.name, given.record.recordId],
    ["filed", true, 2, "Cold Lantern", "rec1"]
  );
  assert.equal(given.record.seasonId, "s2", "the season in force");
  assert.deepEqual(changes.journals.old2, { record: { playedOrder: 3 } });
  assert.deepEqual(changes.journals.pm, { record: { playedOrder: 4 } });
  assert.equal(changes.journals.old1, undefined, "missions before it keep their numbers");
  assert.equal(changes.journals.sl, undefined, "a Planned mission has no number to move");
  assert.deepEqual(changes.result, { playedOrder: 2 });
});

test("a dated entry keeps its date, and a deleted mission's number moves too so numbers stay unique", () => {
  const journals = sample();
  journals[1].deleted = true;
  const changes = treatAsFiledChanges(current({ id: "note", name: "Cold Lantern", createdTime: 99 }, journals), {
    recordId: "rec1",
    date: { year: 1962, month: 3, day: 1 }
  });
  assert.deepEqual(changes.journals.note.record.date, { year: 1962, month: 3, day: 1 });
  assert.equal(changes.journals.note.record.playedOrder, 1, "no old record is dated before it");
  assert.deepEqual(changes.journals.old2, { record: { playedOrder: 3 } });
});

test("with no season the record has none, and a world with no played mission puts it first", () => {
  const changes = treatAsFiledChanges(
    { target: { id: "note", name: "Cold Lantern", createdTime: 5 }, journals: [], seasons: {}, campaign: {} },
    { recordId: "rec1" }
  );
  assert.deepEqual([changes.journals.note.record.playedOrder, changes.journals.note.record.seasonId], [1, null]);
  assert.deepEqual(Object.keys(changes.journals), ["note"]);
});

test("an entry that is gone or already a mission is refused", () => {
  assert.throws(
    () => treatAsFiledChanges(current(null), { recordId: "rec1" }),
    /That journal is gone, or it already holds a mission\./
  );
});

test("the question says where the entry lands", () => {
  assert.equal(
    treatAsFiledLine("Cold Lantern", sample(), 20),
    "Cold Lantern becomes a filed mission, played after Harbour job. You can date it and move it in the played order later."
  );
  assert.equal(
    treatAsFiledLine("Cold Lantern", [], 20),
    "Cold Lantern becomes a filed mission, the first one played. You can date it and move it in the played order later."
  );
});

test("the mission in the setting is placed by the setting's record when its journal's copy lags", () => {
  const journals = [
    journal("old1", "Harbour job", 1, { legacy: true, createdTime: 10 }),
    journal("pm", "Paper Moon", 1, { createdTime: 50 })
  ];
  const changes = treatAsFiledChanges(
    {
      ...current({ id: "note", name: "Cold Lantern", createdTime: 5 }, journals),
      setting: { missionId: "pm" },
      inPlayRecord: { playedOrder: 2, legacy: false }
    },
    { recordId: "rec1" }
  );
  assert.equal(changes.journals.note.record.playedOrder, 1);
  assert.deepEqual(changes.journals.old1, { record: { playedOrder: 2 } });
  assert.deepEqual(changes.journals.pm, { record: { playedOrder: 3 } }, "from the setting's 2, not the lagging 1");
});

test("the question names the mission played just before, across a gap in the numbers", () => {
  const journals = [
    journal("pm", "Paper Moon", 1, { createdTime: 5 }),
    journal("old", "Harbour job", 3, { legacy: true, createdTime: 50 })
  ];
  assert.match(treatAsFiledLine("Cold Lantern", journals, 20), /played after Paper Moon/);
});
