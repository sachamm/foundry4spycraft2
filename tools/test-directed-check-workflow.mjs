import test from "node:test";
import assert from "node:assert/strict";
import { directedDeclarationPlan } from "../module/rules/directed-checks.mjs";
import {
  applyDirectedCheck,
  withDirectedBenefit,
  validateDirectedRoll,
  reviewDirectedBenefit,
  directedBenefitContent,
  teachingPenaltyNotice,
  registerTeachingPenaltyNotices
} from "../module/apps/directed-checks.mjs";
import { snapshot, undoEntry, restoreUpdate } from "../module/apps/undo.mjs";

let serial = 0;
function patch(object, changes) {
  for (const [path, value] of Object.entries(changes)) {
    const keys = path.split(".");
    let at = object;
    for (const key of keys.slice(0, -1)) at = at[key] ??= {};
    const last = keys.at(-1);
    if (last.startsWith("-=")) delete at[last.slice(2)];
    else at[last] = structuredClone(value);
  }
}
function fixture() {
  const messages = [],
    actors = [];
  messages.get = id => messages.find(m => m.id === id);
  const gm = { id: "gc", isGM: true };
  globalThis.game = {
    ready: false,
    user: gm,
    users: [gm, { id: "player", isGM: false }],
    actors,
    messages,
    combats: [],
    time: { worldTime: 100 },
    settings: { get: () => ({ scene: "sceneA", sceneSequence: 4 }) }
  };
  globalThis.foundry = { utils: { escapeHTML: String, randomID: () => `id${++serial}` } };
  globalThis.ui = { notifications: { warn() {}, info() {} } };
  const state = { failTarget: false, loseTargetAck: false, loseReserveAck: false, loseSettleAck: false };
  const actor = (id, ranks) => ({
    id,
    uuid: `Actor.${id}`,
    name: id,
    type: "agent",
    isOwner: true,
    items: [],
    effects: [],
    flags: { spycraft2: {} },
    system: {
      skillTotals: { analysis: { ranks } },
      worldTime: 100,
      usagePeriods: { scene: "sceneA", sceneSequence: 4 }
    },
    testUserPermission: () => true,
    toObject() {
      return structuredClone({ system: this.system, flags: this.flags });
    },
    async update(changes) {
      const granted = Object.keys(changes).some(
        p => p.startsWith("flags.spycraft2.directedBenefits.") && !p.endsWith(".usedBy")
      );
      if (granted && state.failTarget) {
        state.failTarget = false;
        throw Error("Target failed");
      }
      patch(this, changes);
      this.system.directedBenefits = this.flags.spycraft2.directedBenefits ?? {};
      if (granted && state.loseTargetAck) {
        state.loseTargetAck = false;
        throw Error("Grant acknowledgement lost");
      }
      if (Object.keys(changes).some(p => p.endsWith(".usedBy"))) {
        const val = Object.values(changes)[0];
        if (val?.startsWith("ChatMessage.") && state.loseSettleAck) {
          state.loseSettleAck = false;
          throw Error("Settlement acknowledgement lost");
        }
        if (val && !val.startsWith("ChatMessage.") && state.loseReserveAck) {
          state.loseReserveAck = false;
          throw Error("Reservation acknowledgement lost");
        }
      }
      return this;
    }
  });
  const tutor = actor("tutor", 8),
    student = actor("student", 4);
  actors.push(tutor, student);
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    getWhisperRecipients: () => [gm],
    async create(data) {
      const message = {
        ...structuredClone(data),
        id: data._id ?? `id${++serial}`,
        author: gm,
        async update(changes) {
          patch(this, changes);
          return this;
        }
      };
      message.uuid = `ChatMessage.${message.id}`;
      messages.push(message);
      return message;
    }
  };
  globalThis.fromUuidSync = uuid => actors.find(a => a.uuid === uuid) ?? messages.find(m => m.uuid === uuid);
  globalThis.fromUuid = async uuid => fromUuidSync(uuid);
  const declaration = directedDeclarationPlan(tutor.system, {
    id: "lesson",
    tutorUuid: tutor.uuid,
    skillKey: "analysis",
    checkId: "authenticate",
    task: "Authenticate the same document format",
    confirmed: true
  });
  const source = {
    id: "source",
    uuid: "ChatMessage.source",
    author: gm,
    flags: {
      spycraft2: {
        actorUuid: tutor.uuid,
        checkKind: "skill",
        skillKey: "analysis",
        checkId: "authenticate",
        focus: "",
        checkMethod: "roll",
        rollMode: "blindroll",
        resolved: true,
        successConfirmed: true,
        rawTotal: 21,
        effectiveTotal: 21,
        naturalDie: 8,
        directedTeaching: declaration,
        directedTutorBonus: 13,
        directedCompleted: { worldTime: 100, scene: "sceneA", sceneSequence: 4 }
      }
    },
    async update(changes) {
      patch(this, changes);
      return this;
    }
  };
  messages.push(source);
  const apply = () => applyDirectedCheck(source, { observers: [student.uuid], watched: true });
  const proof = () => {
    const { usedBy, ...basis } = student.flags.spycraft2.directedBenefits.lesson;
    return { ...basis, attemptId: `attempt${++serial}` };
  };
  return { state, source, tutor, student, messages, apply, proof };
}

test("GC teaching grants are private, durable, idempotent and cannot be replayed after Undo", async () => {
  const f = fixture(),
    before = snapshot(f.student);
  const event = await f.apply();
  assert.equal(event.state, "completed");
  const grant = f.student.flags.spycraft2.directedBenefits.lesson;
  assert.equal(grant.expiresAt, 580);
  assert.equal(grant.value, 2);
  const receipt = fromUuidSync(grant.sourceUuid);
  assert.deepEqual(receipt.whisper, ["gc", "player"]);
  assert.equal(event.cards[0].recipientUuid, f.student.uuid);
  const entry = undoEntry(f.student, before, snapshot(f.student));
  await f.student.update(restoreUpdate(entry));
  assert.equal(f.student.flags.spycraft2.directedBenefits?.lesson, undefined);
  assert.equal(f.student.flags.spycraft2.directedReceipts.lesson.sourceUuid, f.source.uuid);
  await f.apply();
  assert.equal(f.student.flags.spycraft2.directedBenefits?.lesson, undefined);
});

test("an interrupted target write resumes with the original expiry; a lost committed response never grants twice", async () => {
  for (const mode of ["failTarget", "loseTargetAck"]) {
    const f = fixture();
    f.state[mode] = true;
    if (mode === "failTarget") await assert.rejects(f.apply(), /Target failed/);
    else await f.apply();
    game.time.worldTime = 200;
    await f.apply();
    assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.expiresAt, 580);
    assert.equal(f.messages.filter(m => m.flags?.spycraft2?.directedGrant).length, 1);
  }
});

test("benefit reservations serialize duplicate clicks and retain a posted use despite a lost response", async () => {
  const f = fixture();
  await f.apply();
  const proof = f.proof();
  let calls = 0;
  f.state.loseReserveAck = true;
  f.state.loseSettleAck = true;
  const roll = () =>
    withDirectedBenefit(f.student, proof, async lease => {
      calls++;
      validateDirectedRoll({
        actor: f.student,
        options: { directedBenefit: proof, directedBenefitLease: lease, focus: "" },
        checkKind: "skill",
        skillKey: "analysis",
        checkId: "authenticate"
      });
      await ChatMessage.create({
        flags: { spycraft2: { actorUuid: f.student.uuid, checkKind: "skill", directedBenefit: proof } }
      });
      throw Error("Posted response lost");
    });
  const outcomes = await Promise.allSettled([roll(), roll()]);
  assert.equal(outcomes.filter(o => o.status === "fulfilled").length, 1);
  assert.equal(calls, 1);
  assert.match(f.student.flags.spycraft2.directedBenefits.lesson.usedBy, /^ChatMessage\./);
});

test("Cancel and unposted errors release only the reserved benefit without extending its expiry", async () => {
  const f = fixture();
  await f.apply();
  assert.equal(await withDirectedBenefit(f.student, f.proof(), async () => null), null);
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.usedBy, null);
  await assert.rejects(
    withDirectedBenefit(f.student, f.proof(), async () => {
      throw Error("No post");
    }),
    /No post/
  );
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.usedBy, null);
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.expiresAt, 580);
});

test("the roll boundary rejects an unreserved or altered grant and players cannot issue teaching benefits", async () => {
  const f = fixture();
  await f.apply();
  const proof = f.proof();
  assert.throws(
    () =>
      validateDirectedRoll({
        actor: f.student,
        options: { directedBenefit: proof },
        checkKind: "skill",
        skillKey: "analysis",
        checkId: "authenticate"
      }),
    /Reserve/
  );
  f.student.flags.spycraft2.directedBenefits.lesson.value = 99;
  await assert.rejects(
    withDirectedBenefit(f.student, proof, async () => null),
    /changed/
  );
  game.user = { id: "player", isGM: false };
  await assert.rejects(f.apply(), /GC/);
});

test("GC review recovers an unposted interruption without restarting expiry and refuses a running check", async () => {
  const f = fixture();
  await f.apply();
  const proof = f.proof();
  await withDirectedBenefit(f.student, proof, async () => {
    await assert.rejects(reviewDirectedBenefit(f.student, { benefitId: "lesson", confirmed: true }), /still running/);
    return null;
  });
  f.student.flags.spycraft2.directedBenefits.lesson.usedBy = "orphan";
  f.student.system.worldTime = 1000;
  const result = await reviewDirectedBenefit(f.student, { benefitId: "lesson", confirmed: true });
  assert.equal(result.released, true);
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.usedBy, null);
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.expiresAt, 580);
});

test("GC recovery keeps a posted benefit spent, and a replacement check inherits only its own original grant", async () => {
  const f = fixture();
  await f.apply();
  const proof = f.proof();
  f.student.flags.spycraft2.directedBenefits.lesson.usedBy = proof.attemptId;
  const original = await ChatMessage.create({
    flags: { spycraft2: { actorUuid: f.student.uuid, checkKind: "skill", directedBenefit: proof } }
  });
  const result = await reviewDirectedBenefit(f.student, { benefitId: "lesson", confirmed: true });
  assert.equal(result.posted, original.uuid);
  assert.equal(f.student.flags.spycraft2.directedBenefits.lesson.usedBy, original.uuid);
  f.student.system.worldTime = 1000;
  const ctx = {
    actor: f.student,
    options: { directedBenefit: proof, rerollOf: original.uuid },
    checkKind: "skill",
    skillKey: "analysis",
    checkId: "authenticate"
  };
  assert.doesNotThrow(() => validateDirectedRoll(ctx));
  original.flags.spycraft2.resolved = true;
  assert.throws(() => validateDirectedRoll(ctx), /original skill check/);
});

test("a teaching error lets the GC pay action dice once for a secret penalty on the observers (p.92)", async () => {
  const f = fixture();
  const store = {
    usagePeriods: { scene: "sceneA", sceneSequence: 4, session: "s1" },
    gcActionDice: { session: "s1", value: 5 }
  };
  game.settings = {
    get: (_scope, key) => store[key],
    set: async (_scope, key, value) => (store[key] = structuredClone(value))
  };
  Object.assign(f.source.flags.spycraft2, { successConfirmed: false, errorConfirmed: true, naturalDie: 1 });
  const event = await applyDirectedCheck(f.source, { observers: [f.student.uuid], watched: true, errorDice: 2 });
  assert.equal(event.state, "completed");
  assert.equal(store.gcActionDice.value, 3, "two GC dice are spent");
  const penalty = f.student.flags.spycraft2.directedBenefits.lesson;
  assert.equal(penalty.kind, "penalty");
  assert.equal(penalty.value, -2);
  const receipt = fromUuidSync(penalty.sourceUuid);
  assert.deepEqual(receipt.whisper, ["gc"], "only the GC sees the penalty card");
  await applyDirectedCheck(f.source, { observers: [f.student.uuid], watched: true, errorDice: 2 });
  assert.equal(store.gcActionDice.value, 3, "a repeat press pays nothing again");
  // Two submissions started together: the second finds the first one's plan and its dice are refunded.
  const twice = fixture();
  game.settings = {
    get: (_scope, key) => store[key],
    set: async (_scope, key, value) => (store[key] = structuredClone(value))
  };
  store.gcActionDice = { ...store.gcActionDice, value: 10 };
  const before = 10;
  Object.assign(twice.source.flags.spycraft2, { successConfirmed: false, errorConfirmed: true, naturalDie: 1 });
  const both = await Promise.all([
    applyDirectedCheck(twice.source, { observers: [twice.student.uuid], watched: true, errorDice: 2 }),
    applyDirectedCheck(twice.source, { observers: [twice.student.uuid], watched: true, errorDice: 2 })
  ]);
  assert.deepEqual(
    both.map(e => e.state),
    ["completed", "completed"]
  );
  assert.equal(store.gcActionDice.value, before - 2, "concurrent submissions pay once");
  assert.equal(twice.student.flags.spycraft2.directedBenefits.lesson.value, -2);
  const failed = fixture();
  Object.assign(failed.source.flags.spycraft2, { successConfirmed: false, errorConfirmed: false });
  await assert.rejects(applyDirectedCheck(failed.source, { observers: [failed.student.uuid], watched: true }));
});

test("a secret teaching penalty is matched by hand on the GC side and never shown to the player", async () => {
  const f = fixture();
  const store = {
    usagePeriods: { scene: "sceneA", sceneSequence: 4, session: "s1" },
    gcActionDice: { session: "s1", value: 5 }
  };
  game.settings = {
    get: (_scope, key) => store[key],
    set: async (_scope, key, value) => (store[key] = structuredClone(value))
  };
  Object.assign(f.source.flags.spycraft2, { successConfirmed: false, errorConfirmed: true, naturalDie: 1 });
  await applyDirectedCheck(f.source, { observers: [f.student.uuid], watched: true, errorDice: 2 });
  const penalty = f.student.flags.spycraft2.directedBenefits.lesson;
  // Only a GC's roll dialog offers it, with the task, for a hand match; a player's dialog shows nothing of it.
  assert.equal(directedBenefitContent(f.student, penalty.skillKey, { id: "player", isGM: false }), "");
  assert.match(directedBenefitContent(f.student, penalty.skillKey, { id: "gc", isGM: true }), /identical task/);
  const posted = (fields = {}) => ({
    flags: {
      spycraft2: {
        checkKind: "skill",
        actorUuid: f.student.uuid,
        skillKey: penalty.skillKey,
        checkId: penalty.checkId,
        focus: penalty.focus,
        effectiveTotal: 15,
        ...fields
      }
    }
  });
  const resolve = uuid => (uuid === f.student.uuid ? f.student : null);
  // Choosing it on a roll: only a GC, and only on a blind roll; a public or default roll is refused.
  const roll = (rollMode, user = game.user) => {
    const previous = game.user;
    game.user = user;
    try {
      return validateDirectedRoll({
        actor: f.student,
        options: { directedBenefit: f.proof(), focus: penalty.focus, ...(rollMode ? { rollMode } : {}) },
        checkKind: "skill",
        skillKey: penalty.skillKey,
        checkId: penalty.checkId,
        checkMethod: "roll"
      });
    } finally {
      game.user = previous;
    }
  };
  assert.throws(() => roll(undefined), /roll this check blind/);
  assert.throws(() => roll("publicroll"), /roll this check blind/);
  assert.throws(() => roll("blindroll", { id: "player", isGM: false }), /GC/);
  assert.doesNotThrow(() => roll("blindroll"));
  // Same skill, check and focus: a note for the GC to judge, with the taught task and the penalty.
  const note = teachingPenaltyNotice(posted(), resolve);
  assert.ok(note.includes(penalty.task));
  assert.match(note, /takes -2 on its skill bonus; any result cap still applies/);
  assert.doesNotMatch(note, /total/, "no adjusted total that could ignore a cap");
  // Any other check, or one where the GC already chose the penalty, gets no note.
  assert.equal(teachingPenaltyNotice(posted({ checkId: "elsewhere" }), resolve), null);
  assert.equal(teachingPenaltyNotice(posted({ focus: "Other" }), resolve), null);
  assert.equal(teachingPenaltyNotice(posted({ directedBenefit: { ...penalty } }), resolve), null);
  // The lead GC's client whispers the note to GCs only.
  let handler = null;
  globalThis.Hooks = { on: (name, fn) => name === "createChatMessage" && (handler = fn) };
  globalThis.fromUuidSync = resolve;
  registerTeachingPenaltyNotices();
  const before = f.messages.length;
  game.users.activeGM = game.user;
  await handler(posted());
  const whisper = f.messages.at(-1);
  assert.equal(f.messages.length, before + 1);
  assert.deepEqual(whisper.whisper, ["gc"]);
  assert.ok(whisper.content.includes(penalty.task));
  game.users.activeGM = { id: "other-gc" };
  await handler(posted());
  assert.equal(f.messages.length, before + 1, "another GC's client posts nothing");
});
