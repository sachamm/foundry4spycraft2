/**
 * Code-health ratchets (code council rows, archived in docs/archive/backlog-completed-2026-12-03.md). A count here may fall but never rise; when it falls,
 * lower it in the same change.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = new URL("../", import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), "utf8");
const sources = ["spycraft2.mjs"].concat(
  fs
    .readdirSync(new URL("module", root), { recursive: true })
    .filter(name => name.endsWith(".mjs"))
    .map(name => path.posix.join("module", name.split(path.sep).join("/")))
);

/**
 * Every world or client setting the system registers, and the file that owns it. A new setting is added here in the
 * same change, so this stays the one list of keys.
 */
const SETTINGS = {
  actorFolderSetup: "spycraft2.mjs",
  advanceClockInCombat: "module/apps/game-clock.mjs",
  audioCues: "module/apps/audio-cues.mjs",
  autoFluidEvents: "module/apps/gc/combat.mjs",
  autoOpenOwnAgent: "module/apps/character-ownership.mjs",
  browserEquipOnAdd: "module/apps/browser-init.mjs",
  focusChatOnRoll: "module/apps/chat-focus.mjs",
  campaign: "module/apps/gc/state.mjs",
  characterDefaultOwnership: "module/apps/character-ownership.mjs",
  clock: "module/apps/game-clock.mjs",
  clockVisibleToPlayers: "module/apps/game-clock.mjs",
  conditionFavorites: "module/apps/token-hud-init.mjs",
  conflicts: "module/apps/gc/state.mjs",
  conflictSecrets: "module/apps/gc/state.mjs",
  countAmmunition: "spycraft2.mjs",
  exceptionLogCreation: "module/exceptions.mjs",
  exceptionLogDice: "module/exceptions.mjs",
  exceptionLogGear: "module/exceptions.mjs",
  exceptionLogLastSeenAt: "module/exceptions.mjs",
  exceptionLogLevel: "module/exceptions.mjs",
  exceptionLogOverride: "module/exceptions.mjs",
  exceptionLogXp: "module/exceptions.mjs",
  ownerApprovals: "module/apps/gc/state.mjs",
  fluidInitiative: "module/apps/gc/state.mjs",
  gcActionDice: "spycraft2.mjs",
  gcConsolePosition: "module/apps/gc/state.mjs",
  gcConsoleSections: "module/apps/gc/state.mjs",
  gcRecentChecks: "module/apps/gc/state.mjs",
  gcConsoleView: "module/apps/gc/state.mjs",
  gcConsoleWindow: "module/apps/gc/state.mjs",
  gcFirstCombatSeen: "module/apps/gc/state.mjs",
  gcFirstSessionDone: "module/apps/gc/state.mjs",
  gcTableSetup: "spycraft2.mjs",
  linguistics: "spycraft2.mjs",
  lockMode: "module/rules/gm-locks.mjs",
  mapMeasure: "module/apps/map.mjs",
  migrationRun: "spycraft2.mjs",
  mission: "module/apps/gc/state.mjs",
  missionChoices: "module/apps/gc/missions/choices.mjs",
  missionsNext: "module/apps/gc/state.mjs",
  missionsMigration: "spycraft2.mjs",
  missionDrafts: "module/apps/gc/state.mjs",
  npcDamageCanvasBadge: "module/apps/token-labels.mjs",
  operationJournal: "module/services/operation-journal-init.mjs",
  organizations: "module/apps/gc/state.mjs",
  ownershipReviewDismissed: "module/apps/character-ownership.mjs",
  partialBarrierHugging: "module/data/region-tactical.mjs",
  quickNpcResolve: "module/apps/damage-application-init.mjs",
  relayAutoApprove: "module/apps/gc-relay.mjs",
  relayTimeout: "module/apps/gc-relay.mjs",
  reviewCharacterOwnership: "module/apps/character-ownership.mjs",
  roundReminders: "module/apps/gc/state.mjs",
  roundStateEffects: "module/apps/round-state-effects.mjs",
  sampleActorSetup: "spycraft2.mjs",
  sampleSceneSetup: "spycraft2.mjs",
  sceneState: "module/apps/gc/state.mjs",
  schemaVersion: "spycraft2.mjs",
  seasons: "module/apps/gc/missions/seasons.mjs",
  showDefenseToPlayers: "module/apps/gc-relay.mjs",
  skipRollDialogs: "module/apps/fast-path-setting.mjs",
  soundtrackSetup: "spycraft2.mjs",
  startFlatFooted: "module/apps/gc/state.mjs",
  tokenLinkReviewDismissed: "module/apps/token-links.mjs",
  trustTheTable: "module/apps/dialog-theme.mjs",
  turnNotice: "module/apps/turn-cue.mjs",
  usagePeriodReview: "spycraft2.mjs",
  usagePeriods: "spycraft2.mjs"
};

test("every registered setting is on the key list, in the file the list names", () => {
  const found = {};
  for (const file of sources) {
    const text = read(file);
    for (const match of text.matchAll(/settings\.register\(\s*(?:[\w.]+|"[^"]+"),\s*("[^"]+"|[A-Z_]+)/g)) {
      let key = match[1];
      if (!key.startsWith('"')) {
        const constant = text.match(new RegExp(`\\b${key}\\s*=\\s*"([^"]+)"`));
        assert.ok(constant, `${file}: the setting key ${key} is not a string constant in the same file`);
        key = constant[1];
      } else key = key.slice(1, -1);
      assert.equal(found[key], undefined, `the setting ${key} is registered twice`);
      found[key] = file;
    }
  }
  assert.deepEqual(found, SETTINGS);
});

test("innerHTML assignments do not grow", () => {
  const uses = sources.flatMap(file =>
    read(file)
      .split("\n")
      .filter(line => /\.innerHTML\s*=/.test(line))
      .map(() => file)
  );
  assert.ok(uses.length <= 4, `${uses.length} innerHTML assignments: ${[...new Set(uses)].join(", ")}`);
});

// Dialog bodies typed out as one long line of HTML are hard to review (B-202). Dialogs use formDialog and
// fieldMarkup from module/dialog-fields.mjs, and other markup is split into short pieces. Sample content in
// module/data/ (character biographies) is prose, not dialog markup, and is not counted.
test("no single-line dialog HTML", () => {
  const long = sources
    .filter(file => !file.startsWith("module/data/"))
    .flatMap(file =>
      read(file)
        .split("\n")
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => line.length > 400 && /<(label|fieldset|select|p)[ >]/.test(line))
        .map(({ at }) => at)
    );
  assert.deepEqual(long, [], "Build the dialog from fieldMarkup fields or split the markup into short pieces.");
});

test("every limited-use final attack goes through the one shared workflow (B-203)", () => {
  // limitedFinalAttack reserves the use, checks it is still the one taken, posts and hands it back on failure.
  // An ability that posts a final attack itself would skip those checks.
  const direct = sources.filter(
    file => file !== "module/apps/final-attack.mjs" && /\bpostFinalAttack\s*\(/.test(read(file))
  );
  assert.deepEqual(direct, []);
});

test("resolveSkillCheck's own option list does not grow (B-201)", () => {
  const source = read("module/rules/skills.mjs");
  const start = source.indexOf("export function resolveSkillCheck");
  const open = source.indexOf("  const {\n", start);
  const list = source.slice(open + "  const {\n".length, source.indexOf("  } = input;", open));
  const count = list.split("\n").filter(line => /^\s+\w+/.test(line)).length;
  // Option families that feed one plan helper are listed as skillOptions defaults, not here.
  assert.ok(count <= 60, `resolveSkillCheck destructures ${count} options; move a family into skillOptions instead`);
});

test("actor document mixins open no dialogs of their own (B-207)", () => {
  const dir = new URL("module/documents/actor/", root);
  const opening = fs
    .readdirSync(dir)
    .filter(file => file.endsWith(".mjs") && /\bsystemDialog\b/.test(fs.readFileSync(new URL(file, dir), "utf8")));
  // A method asks through actorPrompt; the dialog itself is registered from module/apps/actor-prompts/.
  assert.deepEqual(opening, []);
});

test("faults stay plain Error, not Refusal (B-200)", () => {
  // Broken installs, schema and migration defects, lock and call-order contracts, failed or unconfirmed saves,
  // corrupt chains, unknown dispatcher actions and wrapped failures must reach the error notice once isRefusal stops
  // counting plain Error, so the script that converts refusals must not turn them into Refusal. Only faults written as
  // a loc`…` literal can be pinned here; a plain string or a concatenated message is reported as not found.
  const faults = [
    "No record shape is declared for",
    "No list shape is declared for",
    "A migration needs a whole-number version",
    "Two migrations share a version.",
    "The resource transaction service is unavailable.",
    "Cannot refresh",
    "The server did not create the expected resource transaction lock.",
    "Ambiguous world setting",
    "the reserved resource-document ID is already used by another item.",
    "Acquire the rule-state lock before",
    "Sample Scenes compendium is unavailable.",
    "Sample Scenes compendium is incomplete.",
    "Sample scene identifier is missing.",
    "GC Tables compendium is unavailable.",
    "GC Tables compendium is incomplete.",
    "review starting dice before starting a session.",
    "The interrupted extra-attack claim needs GC review.",
    "The extra-attack claim was not saved.",
    "Review the starting-dice record source.",
    "Unknown usage period.",
    "Unknown counted unarmed trick.",
    "This bonus-pool identifier already exists.",
    "The shared feat's delivery could not be confirmed.",
    "Temporary feat creation failed.",
    "Temporary Terrain feat creation failed.",
    "Temporary Basic Skill feat creation failed.",
    "The temporary feat was not created.",
    "The Challenge card could not be saved completely.",
    "The saved task does not match the intended progress.",
    "The review could not be cleared.",
    "The final payment is missing from the log.",
    "The saved cash grant needs review.",
    "Review the vitality source before retrying.",
    "The original attack chain is missing or cyclic.",
    "Choose a supported task action.",
    "Choose a listed Cheap Shot operation.",
    "The critical injury record did not settle.",
    "The standard character's subdual Damage save was not logged.",
    "The system feat compendium is unavailable.",
    "The kit catalog is unavailable.",
    "Verify the damage-ledger card before retrying this event.",
    "Review the damage-settlement card before retrying.",
    "Review the Drained card before retrying.",
    "Review the saved Driving Stance outcome before retrying.",
    "Choose a listed Driving Stance hit.",
    "Review the Darting Weapon declaration before retrying.",
    "Review the saved Darting Weapon recovery before retrying.",
    "The falling result was not logged.",
    "The original exposure card needs review before retrying.",
    "Review whether this exposure was applied before retrying.",
    "Review the original teaching history before resuming.",
    "Review whether this observer received the teaching benefit.",
    "Review the posted save and its event binding before retrying.",
    "The typed subdual event was not logged.",
    "Typed lethal damage was not logged.",
    "Shaken was not logged.",
    "This electrical condition is not configured.",
    "The electrical condition was not applied.",
    "Review the nausea duration roll.",
    "The electrical Count loss was not queued.",
    "Open the Falling tool after the system is ready.",
    "The final attack did not post a logged result.",
    "The GC's client does not know this request.",
    "A relayed request cannot come from a GC.",
    "That card cannot be marked this way.",
    "The Personal Stash Gear check did not post a card.",
    "Hazard effects are logged.",
    "The hazard card is still pending.",
    "The hazard could not reserve its resolution.",
    "The acquired item was not uniquely introduced.",
    "The completed Fend movement needs its original card reviewed.",
    "The d12 result is unavailable.",
    "Recover the interrupted DC explosion sequence",
    "Review the interrupted exploding Defense die",
    "Review the interrupted exploding die before completing",
    "NPC packages could not be loaded.",
    "The Power Stance Count did not settle.",
    "Initiative Count did not settle.",
    "A unique Safe House declaration identifier is required.",
    "The correction changed during saving.",
    "Review the Initiative roll results",
    "The saved Safe House declaration is incomplete",
    "The target damage history changed during saving",
    "The Striking final attack did not post its result",
    "Lightning Reflexes Initiative requires asynchronous rolling",
    "derived Wisdom changed during saving.",
    "The takedown save posted no matching card.",
    "The introduced kit does not match its grant.",
    "The two-weapon declaration needs GC review.",
    "The two-weapon review needs confirmation of its saved history.",
    "Review the interrupted Thread the Needle effect; do not apply another hold.",
    "could not be linked to a character.",
    "returned an invalid ${kind} update.",
    "does not fit its shape:",
    "Electrical effects could not be saved.",
    "Review the Superior Cover transaction before retrying.",
    "The original stance attack is missing or cyclic.",
    "Review the saved stance damage use before retrying.",
    "Choose a listed stance damage operation.",
    "The result and delivery are logged. Retry Finish",
    "The Mark declaration was not saved.",
    "Review the NPC Drained card before retrying.",
    "The kit was not created.",
    "The hazard damage was not logged;",
    "The original Fend attack is missing or cyclic.",
    "The standard character's lethal Damage save was not logged.",
    "Bruising was not logged.",
    "The bruising Damage save was not logged.",
    "The standard character's stress Damage save was not logged.",
    "Fire damage was not logged.",
    "The victory history was not saved as prepared.",
    "The hazard card was not saved;",
    "was not created.",
    "NPC Drained was not logged.",
    "The new Shaken source was not created.",
    "The original payment reservation changed before refund.",
    "The refund is missing from the log.",
    "The original Thread the Needle attack chain is missing or cyclic.",
    "Held is not configured.",
    "Choose a listed Thread the Needle operation.",
    "Choose a supported attack action.",
    "Choose a supported quick attack action.",
    "The original Striking final attack chain is missing or cyclic.",
    "Review the saved takedown event before retrying.",
    "Choose a listed takedown operation.",
    "Invalid additional action-die cost or benefit count.",
    "The shared final-attack counter is unavailable.",
    "Invalid action-die cost for an ability source.",
    "Invalid combined ability cost.",
    "Unknown sharing ability."
  ];
  const texts = sources.map(file => [file, read(file)]);
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const fault of faults) {
    // The constructor that opens the same loc`…` literal as the message (a ${…} may come before it).
    const thrown = new RegExp(
      `\\b(Refusal|Error)\\(\\s*loc\`(?:[^\`$]|\\$\\{[^}]*\\}|\\$(?!\\{))*?${escape(fault)}`,
      "g"
    );
    const hits = texts.flatMap(([file, text]) => [...text.matchAll(thrown)].map(m => ({ file, kind: m[1] })));
    assert.ok(hits.length, `Fault message not found in a throw: ${fault}`);
    assert.deepEqual(
      hits.filter(h => h.kind === "Refusal").map(h => h.file),
      [],
      `This fault must stay plain Error: ${fault}`
    );
  }
  // Outside module/rules/, every `throw Error(loc`…`)` is a pinned fault; a refusal throws Refusal. Error objects built
  // for a rollback or a list of failures are not thrown here and are left to the hand-sorting pass.
  const plainLoc = /\bthrow\s+(?:new\s+)?Error\(\s*loc`((?:[^`$]|\$\{[^}]*\}|\$(?!\{))*)`/g;
  const unpinned = texts
    .filter(([file]) => !file.startsWith("module/rules/"))
    .flatMap(([file, text]) => [...text.matchAll(plainLoc)].map(m => [file, m[1]]))
    .filter(([, message]) => !faults.some(fault => message.includes(fault)))
    .map(([file, message]) => `${file}: ${message}`);
  assert.deepEqual(unpinned, [], "Throw Refusal for a refusal, or pin a real fault in this list.");
});

test("rule refusals throw Refusal rather than plain Error (B-200)", () => {
  const plainError = /(?<![A-Za-z0-9_$.])(?:new\s+)?Error\(/g;
  const count = list => list.reduce((sum, file) => sum + (read(file).match(plainError)?.length ?? 0), 0);
  const rulePlain = count(sources.filter(file => file.startsWith("module/rules/")));
  assert.equal(
    rulePlain,
    4,
    "New rule refusals in module/rules/ must throw Refusal (only 4 API-contract/system-fault Errors remain)."
  );
  const totalPlain = count(sources);
  assert.equal(totalPlain, 271, "Use Refusal for rule refusals, or lower this cap when more modules migrate.");
});
