import test from "node:test";
import assert from "node:assert/strict";

const notices = [];
globalThis.ui = { notifications: { info: text => notices.push(text) } };
globalThis.game = { user: { id: "u1", isGM: false }, settings: { get: () => true } };
const { announceTurn, isMyTurn } = await import("../module/apps/turn-cue.mjs");

const combat = owner => ({
  started: true,
  combatant: { name: "Vector", defeated: false, actor: { testUserPermission: user => user.id === owner } }
});

test("a player hears when the combat reaches a character they control", () => {
  assert.equal(announceTurn(combat("u1"), { turn: 2 }), true);
  assert.deepEqual(notices, ["Your turn: Vector."]);
  assert.equal(announceTurn(combat("u2"), { turn: 3 }), false, "someone else's character");
  assert.equal(announceTurn(combat("u1"), { active: true }), false, "not a turn change");
  game.user.isGM = true;
  assert.equal(isMyTurn(combat("u1")), false, "the GC is not told about every turn");
  game.user.isGM = false;
  game.settings.get = () => false;
  assert.equal(announceTurn(combat("u1"), { round: 2 }), false, "turned off");
});

test("owners hear Ready, its trigger and Delay changes, and an exhausted turn is not announced as Your turn", async () => {
  const { announceInitiativeAction } = await import("../module/apps/turn-cue.mjs");
  game.user.isGM = false;
  game.settings.get = () => true;
  const fight = combat("u1");
  fight.round = 3;
  const own = fight.combatant;
  own.flags = { spycraft2: { actions: { round: 3, used: 2 } } };
  assert.equal(isMyTurn(fight), false);
  const before = notices.length;
  assert.equal(
    announceInitiativeAction(own, { flags: { spycraft2: { readied: { round: 3, trigger: "the door opens" } } } }),
    true
  );
  assert.match(notices.at(-1), /the door opens/);
  assert.equal(
    announceInitiativeAction(own, {
      flags: { spycraft2: { readiedTriggered: { round: 3, turn: 1, used: false, lapsed: false } } }
    }),
    true
  );
  assert.match(notices.at(-1), /Take one half action now/);
  assert.equal(
    announceInitiativeAction(own, { initiative: 12, flags: { spycraft2: { fluid: { delayed: 4 } } } }),
    true
  );
  assert.match(notices.at(-1), /Count 12/);
  assert.equal(announceInitiativeAction(own, { flags: { spycraft2: { readiedTriggered: { used: true } } } }), false);
  assert.equal(
    announceInitiativeAction(combat("u2").combatant, { flags: { spycraft2: { readied: { trigger: "private" } } } }),
    false
  );
  assert.equal(notices.length, before + 3);
});

test("visible NPC turn notices are public, while hidden or unplaced NPCs remain private", async () => {
  const { combatNoticeAudience } = await import("../module/apps/gc/combat.mjs");
  assert.deepEqual(combatNoticeAudience({ token: { hidden: false, object: { visible: true } } }), { whisper: false });
  assert.deepEqual(combatNoticeAudience({ token: { hidden: true, object: { visible: true } } }), { whisper: true });
  assert.deepEqual(combatNoticeAudience({ hidden: true, token: { hidden: false } }), { whisper: true });
  assert.deepEqual(combatNoticeAudience({}), { whisper: true });
  assert.deepEqual(combatNoticeAudience({ hasPlayerOwner: true }), { whisper: false });
  const { announceInitiativeAction } = await import("../module/apps/turn-cue.mjs");
  const own = combat("u1").combatant;
  assert.equal(announceInitiativeAction(own, { flags: { spycraft2: { readied: null } } }), true);
  assert.match(notices.at(-1), /readied action ended/);
});

test("triggering a readied action announces only triggered, while lapse and cancel still announce ended", async () => {
  const { announceInitiativeAction } = await import("../module/apps/turn-cue.mjs");
  game.user = { id: "u1", isGM: false };
  game.settings.get = () => true;
  const own = combat("u1").combatant;
  const before = notices.length;

  // Step 1 of triggerReadied: readied cleared with readiedTriggering: true -> silent.
  assert.equal(
    announceInitiativeAction(own, { flags: { spycraft2: { readied: null, readiedTriggering: true } } }),
    false
  );
  // Step 2 of triggerReadied: readiedTriggered set with readiedTriggering: false -> single triggered notice.
  assert.equal(
    announceInitiativeAction(own, {
      flags: {
        spycraft2: {
          readiedTriggering: false,
          readiedTriggered: { round: 2, turn: 1, used: false, lapsed: false, trigger: "door opens" }
        }
      }
    }),
    true
  );
  assert.equal(notices.length, before + 1);
  assert.match(notices.at(-1), /readied action triggered/i);
  assert.doesNotMatch(notices.at(-1), /ended/i);

  // Failed-trigger rollback does not re-announce "readied".
  assert.equal(
    announceInitiativeAction(own, {
      flags: { spycraft2: { readied: { round: 2, trigger: "door opens" }, readiedTriggering: false } }
    }),
    false
  );
  assert.equal(notices.length, before + 1);

  // Lapse (readied: null without readiedTriggering) and Undo cancel (-=readied) still announce ended.
  assert.equal(announceInitiativeAction(own, { flags: { spycraft2: { readied: null } } }), true);
  assert.match(notices.at(-1), /readied action ended/i);
  assert.equal(announceInitiativeAction(own, { flags: { spycraft2: { "-=readied": null } } }), true);
  assert.match(notices.at(-1), /readied action ended/i);
  assert.equal(announceInitiativeAction(own, { flags: { spycraft2: { readiedTriggered: { lapsed: true } } } }), true);
  assert.match(notices.at(-1), /readied action ended/i);
});
