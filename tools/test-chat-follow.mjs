import test from "node:test";
import assert from "node:assert/strict";
import { appliedToUser, concernsUser } from "../module/apps/chat-follow.mjs";

const player = { id: "p1", isGM: false },
  gm = { id: "gm", isGM: true };

test("a new card concerns its author, a whisper's recipients and the owner of its target", () => {
  globalThis.fromUuidSync = uuid => (uuid === "Actor.mine" ? { isOwner: true } : { isOwner: false });
  assert.equal(concernsUser({ author: { id: "p1" } }, player), true);
  assert.equal(concernsUser({ author: { id: "gm" }, whisper: ["p1"] }, player), true);
  assert.equal(concernsUser({ author: { id: "gm" }, whisper: ["p2"] }, player), false);
  const aimed = { author: { id: "p9" }, flags: { spycraft2: { attackContext: { targetActorUuid: "Actor.mine" } } } };
  assert.equal(concernsUser(aimed, player), true);
  assert.equal(concernsUser(aimed, gm), false, "the GC follows only their own cards and whispers");
  const other = { author: { id: "gm" }, flags: { spycraft2: { attackContext: { targetActorUuid: "Actor.other" } } } };
  assert.equal(concernsUser(other, player), false);
});

test("damage written onto a card is followed by its author and by the target's player", () => {
  globalThis.fromUuidSync = uuid => (uuid === "Actor.mine" ? { isOwner: true } : { isOwner: false });
  const change = uuid => ({ flags: { spycraft2: { damageAppliedBy: { a1: { targetUuid: uuid } } } } });
  assert.equal(appliedToUser({ author: { id: "gm" } }, change("Actor.mine"), player), true);
  assert.equal(appliedToUser({ author: { id: "gm" } }, change("Actor.other"), player), false);
  assert.equal(appliedToUser({ author: { id: "p1" } }, change("Actor.other"), player), true);
  assert.equal(appliedToUser({ author: { id: "p1" } }, change("Actor.other"), gm), false);
  assert.equal(appliedToUser({ author: { id: "p1" } }, { flags: { spycraft2: { resolved: true } } }, player), false);
  const undone = { flags: { spycraft2: { damageAppliedBy: { "-=a1": null } } } };
  assert.equal(appliedToUser({ author: { id: "p1" } }, undone, player), false, "an undo is not followed");
});
