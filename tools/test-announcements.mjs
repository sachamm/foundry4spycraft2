import test from "node:test";
import assert from "node:assert/strict";
import { announce, messageAnnouncements } from "../module/announcements.mjs";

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
