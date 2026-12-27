import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MISSION_EXPORT_FORMAT, prepareMissionImport } from "../module/apps/gc/missions/export-import.mjs";
import {
  ROW_RESULTS,
  defaultMissionRecord,
  defaultStoryScene,
  missionRecordProblems
} from "../module/apps/gc/missions/record.mjs";
import { withMissionCounts } from "../module/apps/gc/missions/counts.mjs";
import { missionBaseXP } from "../module/rules/gc/mission.mjs";
import { missionCatalog } from "../module/rules/gc/mission-catalog.mjs";

const root = resolve(import.meta.dirname, "..");
const specPath = resolve(root, "docs/mission-import-spec.md");
const specText = readFileSync(specPath, "utf8");

function sectionOf(markdown, headingPrefix) {
  const start = markdown.indexOf(headingPrefix);
  assert.ok(start >= 0, `Missing section "${headingPrefix}" in docs/mission-import-spec.md`);
  const rest = markdown.slice(start + headingPrefix.length);
  const next = rest.search(/\r?\n## /);
  return next >= 0 ? markdown.slice(start, start + headingPrefix.length + next) : markdown.slice(start);
}

function extractMissionExamples(markdown) {
  const examplesSection = sectionOf(markdown, "## 8. Ready-to-import JSON examples");
  const examples = [];
  const fenceRe = /```json\r?\n([\s\S]*?)```/g;
  for (const match of examplesSection.matchAll(fenceRe)) {
    const parsed = JSON.parse(match[1]);
    assert.equal(parsed?.format, MISSION_EXPORT_FORMAT, "Every JSON block in section 8 must be a spycraft2.mission");
    examples.push({ raw: match[1], parsed });
  }
  return examples;
}

test("docs/mission-import-spec.md contains at least two valid spycraft2.mission examples", () => {
  const examples = extractMissionExamples(specText);
  assert.ok(examples.length >= 2, `Expected at least 2 mission JSON examples, found ${examples.length}`);

  for (const [index, { raw }] of examples.entries()) {
    for (const includeState of [true, false]) {
      let seq = 0;
      const imported = prepareMissionImport(raw, {
        missions: [],
        newId: () => `testId${String(++seq).padStart(10, "0")}`,
        noneOwnership: 0,
        includeState
      });
      assert.deepEqual(
        missionRecordProblems(imported.record),
        [],
        `Example ${index + 1} (includeState=${includeState}) failed missionRecordProblems`
      );
      const xp = missionBaseXP(withMissionCounts(imported.record), missionCatalog, { planned: true });
      assert.deepEqual(
        xp.warnings,
        [],
        `Example ${index + 1} (includeState=${includeState}) produced missionBaseXP warnings: ${xp.warnings.join("; ")}`
      );
    }
  }
});

test("complete mission JSON example remaps notesPageId, handouts, and internal @UUID links on import", () => {
  const examples = extractMissionExamples(specText);
  assert.ok(examples.length >= 2);
  const complete = examples[1];

  let seq = 0;
  const imported = prepareMissionImport(complete.raw, {
    missions: [],
    newId: () => `newId${String(++seq).padStart(11, "0")}`,
    noneOwnership: 0,
    includeState: true
  });

  const pageIds = new Set(imported.pages.map(page => page._id));
  const byName = new Map(imported.pages.map(page => [page.name, page]));

  assert.equal(imported.journalId, "newId00000000001");
  for (const [sceneId, scene] of Object.entries(imported.record.storyScenes)) {
    assert.ok(scene.notesPageId, `Story scene ${sceneId} should have a remapped notesPageId`);
    assert.ok(pageIds.has(scene.notesPageId), `Story scene ${sceneId} notesPageId should match a fresh page ID`);
    assert.ok(!scene.notesPageId.startsWith("page"), `Story scene ${sceneId} notesPageId should not keep source ID`);
  }

  const handoutPage = byName.get("Concourse Diagram");
  const arrivalPage = byName.get("Freight Concourse notes");
  const vaultPage = byName.get("Relay Vault notes");
  const briefingPage = byName.get("Briefing");
  const gcNotesPage = byName.get("GC notes");
  assert.ok(handoutPage && arrivalPage && vaultPage && briefingPage && gcNotesPage);

  assert.deepEqual(imported.record.storyScenes.intel.handouts, [
    `JournalEntry.${imported.journalId}.JournalEntryPage.${handoutPage._id}`
  ]);
  assert.match(
    briefingPage.text.content,
    new RegExp(`@UUID\\[JournalEntry\\.${imported.journalId}\\.JournalEntryPage\\.${handoutPage._id}\\]`)
  );
  assert.match(briefingPage.text.content, new RegExp(`@UUID\\[\\.${arrivalPage._id}\\]`));
  assert.match(briefingPage.text.content, new RegExp(`@UUID\\[JournalEntry\\.${imported.journalId}\\]`));
  assert.doesNotMatch(briefingPage.text.content, /srcJournal000001|pageHandout00001|pageArrival00001/);

  assert.match(gcNotesPage.text.content, new RegExp(`@UUID\\[\\.JournalEntryPage\\.${vaultPage._id}\\]`));
  assert.doesNotMatch(gcNotesPage.text.content, /pageVault0000001/);
  assert.equal(gcNotesPage.flags?.spycraft2?.gcNotes, true);
});

test("docs/mission-import-spec.md documents every FIELDS key, defaultStoryScene key, ROW_RESULTS value, and catalog ID", () => {
  const recordSection = sectionOf(specText, "## 3. Mission data");
  const catalogSection = sectionOf(specText, "## 4. Row schemas");
  const scenesSection = sectionOf(specText, "## 5. Story scenes");

  const missingRecordKeys = Object.keys(defaultMissionRecord()).filter(key => !recordSection.includes(`\`${key}\``));
  assert.deepEqual(missingRecordKeys, [], `Undocumented record keys: ${missingRecordKeys.join(", ")}`);

  const missingSceneKeys = Object.keys(defaultStoryScene()).filter(key => !scenesSection.includes(`\`${key}\``));
  assert.deepEqual(missingSceneKeys, [], `Undocumented story scene keys: ${missingSceneKeys.join(", ")}`);

  const missingRowResults = ROW_RESULTS.filter(result => !scenesSection.includes(`\`"${result}"\``));
  assert.deepEqual(missingRowResults, [], `Undocumented ROW_RESULTS values: ${missingRowResults.join(", ")}`);

  const gcTables = JSON.parse(readFileSync(resolve(root, "src/data/gc-tables.json"), "utf8"));
  for (const group of ["security", "gearRestrictions", "exposure", "events"]) {
    const missing = gcTables[group].map(entry => entry.id).filter(id => !catalogSection.includes(`\`${id}\``));
    assert.deepEqual(missing, [], `Undocumented ${group} catalog IDs: ${missing.join(", ")}`);
  }

  const qualities = JSON.parse(readFileSync(resolve(root, "src/data/campaign-qualities.json"), "utf8"));
  const missingQualities = qualities.map(entry => entry.id).filter(id => !catalogSection.includes(`\`${id}\``));
  assert.deepEqual(missingQualities, [], `Undocumented campaign quality IDs: ${missingQualities.join(", ")}`);
});
