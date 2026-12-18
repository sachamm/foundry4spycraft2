import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/*
 * The mission write path's ratchet (docs/design/gc-console.md 11.2: "a lint rule forbids writes outside the
 * registry"). Every mission write is to become a named operation in module/apps/gc/missions/ops.mjs. Until the
 * switch-over (#491) moves today's writers, this list names each file that still writes mission state directly and
 * how many such places it has. The count of a file may only fall, and a file not listed may have none.
 *
 * - You removed a direct write: lower that file's number here (or delete its line at 0) in the same change.
 * - Your new file must write before it can use named operations (build contract, decision 5): add one line for it
 *   to NEW_FILES with the issue that will move it. The switch-over checks that list is empty.
 * - Anything else: make the write a named operation instead (registerMissionOp, then missionOp).
 *
 * What counts as a direct write:
 *   - game.settings.set(…, "mission" | "sceneState" | "campaign" | "seasons", …)
 *   - a call of setMission, updateMission, setSceneState or setCampaign (module/apps/gc/state.mjs)
 *   - any mention of a mission journal's record flag: setFlag or unsetFlag(…, "mission"), "flags.spycraft2.mission"
 *     (also with Foundry's == and -= key marks), MISSION_FLAG
 */
const WRITERS = {
  // Today's writers (the plan's writer inventory). Those that stay in use after the switch-over are named
  // operations (missions/today-writes-core.mjs); the old console's mission dialogs went at the switch-over (#491).
  "module/apps/gc/mission.mjs": 2,
  "module/apps/gc/state.mjs": 4,
  "tools/lib/glass-wake-setup.mjs": 1
};
/**
 * Files of the redesign that write directly until they move to named operations, with the issue that moves each.
 * A listed file may write any number of times, and need not exist yet (its pull request may merge after this one).
 */
const NEW_FILES = {
  "module/apps/gc/missions/console/campaign/create.mjs": "#484",
  // Applies today's named operations on this client while missionsNext is off; that branch goes with the gate.
  "module/apps/gc/missions/today-writes.mjs": "#491"
};
/** The write path itself, the readers that define the flag, and the one-time migration that runs before both. */
const EXEMPT = [
  "module/apps/gc/missions/migrate.mjs",
  "module/apps/gc/missions/ops.mjs",
  "module/apps/gc/missions/ops-core.mjs",
  "module/apps/gc/missions/access.mjs"
];

const root = new URL("../", import.meta.url);
const listed = dir =>
  fs
    .readdirSync(new URL(dir, root), { recursive: true })
    .filter(name => name.endsWith(".mjs"))
    .map(name => path.posix.join(dir, name.split(path.sep).join("/")));
const sources = ["spycraft2.mjs", ...listed("module"), ...listed("tools/lib").filter(file => /glass-wake/.test(file))];

const PATTERNS = [
  /settings\s*\.\s*set\(\s*[\w.$"'`]+\s*,\s*["'`](mission|sceneState|campaign|seasons)["'`]/g,
  /(?<![\w$])(setMission|updateMission|setSceneState|setCampaign)\s*\(/g,
  /(?:un)?setFlag\(\s*[\w.$"'`]+\s*,\s*["'`]mission["'`]/g,
  /flags\.spycraft2\.(?:==|-=)?mission(?![\w])/g,
  /(?:\bspycraft2["'`]?|\[SYSTEM)\]?\s*:\s*\{\s*["'`]?(?:==|-=)?mission["'`]?\s*[:,}]/g,
  /\bMISSION_FLAG\b/g
];
/** Direct mission writes in a source text; a function's own definition is not a call of it. */
export function missionWrites(text) {
  const code = text
    .replace(/^\s*import\b[^;]*?\bfrom\s*["'][^"']+["'];?/gm, "")
    .split("\n")
    .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .filter(line => !/\bfunction\s+(setMission|updateMission|setSceneState|setCampaign)\s*\(/.test(line))
    .filter(line => !/^\s*import\b/.test(line))
    .join("\n");
  return PATTERNS.reduce((sum, pattern) => sum + (code.match(pattern)?.length ?? 0), 0);
}

test("the counter sees each kind of direct mission write and skips comments, imports and definitions", () => {
  assert.equal(missionWrites('await game.settings.set(SYSTEM, "mission", next);'), 1);
  assert.equal(missionWrites('game.settings.set("spycraft2", "seasons", all)'), 1);
  assert.equal(missionWrites('game.settings.set(SYSTEM, "conflicts", all)'), 0);
  assert.equal(missionWrites("await updateMission({ notes });\n  return setSceneState({ dramatic: true });"), 2);
  assert.equal(missionWrites("export async function setMission(mission) {"), 0);
  assert.equal(missionWrites('import { setMission } from "./state.mjs";'), 0);
  assert.equal(missionWrites('import {\n  MISSION_FLAG,\n  setMission\n} from "./access.mjs";\nsetMission(x);'), 1);
  assert.equal(missionWrites("// setMission(x) was here"), 0);
  assert.equal(missionWrites('journal.setFlag("spycraft2", "mission", record)'), 1);
  assert.equal(missionWrites('journal.update({ "flags.spycraft2.mission": record })'), 1);
  assert.equal(missionWrites('actor.update({ "flags.spycraft2.missionNotes": 1 })'), 0);
  assert.equal(missionWrites('journal.update({ "flags.spycraft2.==mission": record })'), 1);
  assert.equal(missionWrites('journal.update({ "flags.spycraft2.-=mission": null })'), 1);
  assert.equal(missionWrites('journal.unsetFlag("spycraft2", "mission")'), 1);
  assert.equal(missionWrites("flags: { [SYSTEM]: { [MISSION_FLAG]: record } }"), 1);
  assert.equal(missionWrites("await state.setMission(next);"), 1);
  assert.equal(missionWrites("journal.update({ flags: { spycraft2: { mission: record } } })"), 1);
  assert.equal(missionWrites("journal.update({ flags: { [SYSTEM]: { mission: record } } })"), 1);
  assert.equal(missionWrites("journal.update({ flags: { spycraft2: { mission } } })"), 1);
  assert.equal(missionWrites('journal.update({ "flags.spycraft2": { mission: record } })'), 1);
  assert.equal(missionWrites('await missionOp("addObjective", { title })'), 0);
});

test("mission state is written only through named operations, apart from the listed writers", () => {
  const found = {};
  for (const file of sources) {
    if (EXEMPT.includes(file) || file in NEW_FILES) continue;
    const count = missionWrites(fs.readFileSync(new URL(file, root), "utf8"));
    if (count) found[file] = count;
  }
  const grew = Object.entries(found)
    .filter(([file, count]) => count > (WRITERS[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} direct mission writes, ${WRITERS[file] ?? 0} allowed`);
  assert.deepEqual(grew, [], "Write mission state with missionOp (module/apps/gc/missions/ops.mjs), not directly.");
  const fell = Object.entries(WRITERS)
    .filter(([file, count]) => (found[file] ?? 0) < count)
    .map(([file, count]) => `${file}: now ${found[file] ?? 0}, listed ${count}`);
  assert.deepEqual(
    fell,
    [],
    "A writer moved to named operations: lower its number in tools/test-missions-writers.mjs."
  );
  assert.deepEqual(
    Object.keys(NEW_FILES).filter(file => file in WRITERS || !/^#\d+$/.test(NEW_FILES[file])),
    [],
    "A new file is listed once, with the issue that moves it to named operations."
  );
});
