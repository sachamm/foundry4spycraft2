import test from "node:test";
import assert from "node:assert/strict";
import { announce, messageAnnouncements } from "../module/announcements.mjs";

test("a character's spoken attack uses the same numbered scene name as its cards", () => {
  const token = {
    documentName: "Token",
    name: "Lookout",
    parent: { tokens: [] },
    flags: { spycraft2: { tokenNumber: 4 } }
  };
  const actor = { uuid: "Actor.guard", name: "Security guard", token, isOwner: true };
  const message = {
    id: "numbered",
    flags: { spycraft2: { actorUuid: actor.uuid, checkKind: "attack", effectiveTotal: 17 } }
  };
  const rows = messageAnnouncements(message, { user: { id: "owner", isGM: false }, lookup: () => actor });
  assert.match(rows[0].text, /^Lookout #4, attack 17/);
  assert.doesNotMatch(rows[0].text, /Security guard/);
});

test("one combat-start notice reaches players without exposing a hidden roster", () => {
  const message = {
    id: "start-summary",
    flags: { spycraft2: { combatStartNotice: "Combat begins. Characters start flat-footed." } }
  };
  const rows = messageAnnouncements(message, { user: { id: "player", isGM: false } });
  assert.equal(rows.length, 1);
  assert.match(rows[0].text, /Characters start flat-footed/);
  message.whisper = ["gc"];
  assert.deepEqual(messageAnnouncements(message, { user: { id: "player", isGM: false } }), []);
});

test("a damage target hears waiting damage, then the applied DR report without another waiting notice", () => {
  const target = { uuid: "Actor.target", name: "Defender", isOwner: true };
  const attacker = { uuid: "Actor.hidden", name: "Hidden attacker", isOwner: false, visible: false };
  const lookup = uuid => (uuid === target.uuid ? target : uuid === attacker.uuid ? attacker : null);
  const user = { id: "player", isGM: false };
  const message = {
    id: "damage-notice",
    isAuthor: false,
    speaker: { alias: "Unknown attacker" },
    flags: {
      spycraft2: {
        actorUuid: attacker.uuid,
        checkKind: "damage",
        effectiveTotal: 9,
        sourceAttack: { targetUuid: target.uuid }
      }
    }
  };
  const waiting = messageAnnouncements(message, { user, lookup });
  assert.match(waiting.find(entry => entry.notify).text, /Defender: 9 damage before damage reduction is waiting/);
  assert.doesNotMatch(JSON.stringify(waiting), /Hidden attacker/);
  message.flags.spycraft2.damageAppliedBy = {
    receipt: { targetUuid: target.uuid, report: ["DR stopped 4. Defender loses 5 vitality; 8 vitality remain."] }
  };
  const applied = messageAnnouncements(message, { user, lookup });
  assert.ok(applied.some(entry => /DR stopped 4/.test(entry.text)));
  assert.equal(
    applied.some(entry => entry.key.includes("damageWaiting")),
    false
  );
  message.whisper = ["gc"];
  assert.deepEqual(messageAnnouncements(message, { user, lookup }), []);
});

test("damage reports and pending saves address the affected owner, and cover outcomes identify stopped shots", () => {
  const target = { uuid: "Actor.target", name: "Defender", isOwner: true };
  const user = { isGM: false },
    lookup = uuid => (uuid === target.uuid ? target : null);
  const report = {
    id: "save-notice",
    flags: {
      spycraft2: {
        actorUuid: target.uuid,
        checkKind: "note",
        damageReport: ["Defender: 3 wounds remain."],
        pendingSave: { saveKey: "fort", dc: 15 }
      }
    }
  };
  const rows = messageAnnouncements(report, { user, lookup });
  assert.ok(rows.some(entry => entry.text.includes("3 wounds remain")));
  assert.match(rows.find(entry => entry.notify).text, /Defender: Fortitude save DC 15 is due/);
  report.flags.spycraft2.pendingSave.rolled = true;
  assert.equal(
    messageAnnouncements(report, { user, lookup }).some(entry => entry.notify),
    false
  );
  const attack = {
    id: "cover-notice",
    flags: {
      spycraft2: {
        checkKind: "attack",
        attackContext: { targetActorUuid: target.uuid },
        coverInterception: { record: { id: "cover", rows: [{ result: "held" }, { result: "penetrated" }] } }
      }
    }
  };
  assert.equal(
    messageAnnouncements(attack, { user, lookup }).find(entry => entry.notify).text,
    "Cover stopped 1 shot aimed at Defender."
  );
  target.isOwner = false;
  assert.deepEqual(
    messageAnnouncements(report, { user, lookup }),
    [],
    "unrelated owners do not hear private health details"
  );
});

test("attack outcomes include the total and word, hide Defense, and deduplicate event delivery", () => {
  const actor = { name: "Agent", isOwner: true };
  const message = {
    id: "announcement-attack",
    isAuthor: true,
    flags: {
      spycraft2: {
        actorUuid: "Actor.a",
        checkKind: "attack",
        effectiveTotal: 18,
        attackResolution: { hit: false, defense: 23, defenseHidden: true }
      }
    }
  };
  const [entry] = messageAnnouncements(message, { user: { isGM: false }, lookup: () => actor });
  assert.equal(entry.text, "Agent, attack 18: miss.");
  assert.doesNotMatch(entry.text, /23/);
  assert.equal(announce(entry.text, { key: entry.key }), entry.text);
  assert.equal(announce(entry.text, { key: entry.key }), "");
});

test("secret rolls stay silent and a checked Defense is announced only to the GC", () => {
  const message = {
    id: "announcement-defense",
    isAuthor: true,
    blind: true,
    flags: {
      spycraft2: { checkKind: "attack", effectiveTotal: 15, incomingDefense: { targetUuid: "Actor.target", total: 20 } }
    }
  };
  assert.deepEqual(messageAnnouncements(message, { user: { isGM: false } }), []);
  const rows = messageAnnouncements(message, { user: { isGM: true }, lookup: () => null });
  assert.match(rows.at(-1).text, /sent checked Defense 20/);
  message.blind = false;
  const player = messageAnnouncements(message, { user: { isGM: false }, lookup: () => null });
  assert.equal(player.length, 1);
  assert.doesNotMatch(player[0].text, /20/);
});

test("spoken attack cues include error and threat without disclosing Defense", () => {
  for (const [naturalDie, word] of [
    [1, "Error"],
    [20, "Threat"]
  ]) {
    const message = {
      id: "cue",
      isAuthor: true,
      flags: {
        spycraft2: {
          checkKind: "attack",
          effectiveTotal: 12,
          naturalDie,
          error: 1,
          threat: 20
        }
      }
    };
    const [entry] = messageAnnouncements(message, { user: { isGM: false } });
    assert.match(entry.text, new RegExp(word));
  }
});
