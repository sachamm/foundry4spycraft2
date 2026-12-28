import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

function makeActor(id, { type = "agent", name = id, owners = [], skills = {}, isOwner = true } = {}) {
  const ownership = Object.fromEntries(owners.map(u => [u.id, 3]));
  return {
    id,
    uuid: `Actor.${id}`,
    name,
    type,
    isOwner,
    hasPlayerOwner: owners.length > 0,
    ownership,
    items: [],
    flags: { spycraft2: {} },
    system: { skillTotals: skills },
    testUserPermission(user, level) {
      return level === "OWNER" && (user?.isGM || owners.some(o => o.id === user?.id));
    }
  };
}

function setupWorld({ isGM = true, userId = "gc1", worldId = "w1", users = [], actors = [] } = {}) {
  const clientStore = new Map();
  const worldStore = new Map();
  const messages = [];
  const queries = {};
  const notices = [];
  const userList = users.length ? users : [{ id: userId, name: "GC", isGM, active: true }];
  userList.get = id => userList.find(u => u.id === id) ?? null;
  userList.find = Array.prototype.find.bind(userList);
  userList.activeGM = userList.find(u => u.isGM && u.active) ?? null;

  globalThis.CONFIG = {
    queries,
    SPYCRAFT: {
      skills: {
        notice: {
          key: "notice",
          name: "Notice",
          focus: false,
          checks: [{ id: "awareness", name: "Awareness Check", mode: "Passive", attributes: ["wis"] }]
        },
        medicine: {
          key: "medicine",
          name: "Medicine",
          focus: false,
          checks: [
            { id: "first-aid", name: "First Aid Check", mode: "Active" },
            { id: "stabilize", name: "Stabilize Check", mode: "Active" }
          ]
        },
        analysis: {
          key: "analysis",
          name: "Analysis",
          focus: false,
          checks: [{ id: "authenticate", name: "Authenticate Check", mode: "Secret" }]
        },
        cultures: {
          key: "cultures",
          name: "Cultures",
          focus: true,
          checks: [{ id: "communication", name: "Communication Check", mode: "Secret" }]
        }
      }
    }
  };
  globalThis.foundry = {
    utils: {
      escapeHTML,
      randomID: (() => {
        let n = 0;
        return () => `id${++n}`;
      })()
    }
  };
  globalThis.ui = {
    notifications: {
      info: msg => notices.push({ kind: "info", msg }),
      warn: msg => notices.push({ kind: "warn", msg })
    }
  };
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
      this.total = 12;
    }
    async evaluate() {
      return this;
    }
  };
  globalThis.ChatMessage = {
    getSpeaker: ({ actor } = {}) => ({ alias: actor?.name ?? "" }),
    async create(data) {
      const msg = { ...structuredClone(data), id: `msg${messages.length + 1}`, author: userList[0] };
      messages.push(msg);
      return msg;
    }
  };
  globalThis.game = {
    world: { id: worldId },
    user: userList.find(u => u.id === userId) ?? userList[0],
    users: userList,
    actors,
    messages,
    i18n: { localize: String },
    settings: {
      register() {},
      get(_sys, key) {
        if (key === "gcAdjudicationSecrets" || key === "gcRecentChecks" || key === "conflictSecrets") {
          return clientStore.get(key) ?? (key === "gcRecentChecks" ? [] : {});
        }
        return worldStore.get(key) ?? {};
      },
      async set(_sys, key, val) {
        if (key === "gcAdjudicationSecrets" || key === "gcRecentChecks" || key === "conflictSecrets") {
          clientStore.set(key, structuredClone(val));
        } else {
          worldStore.set(key, structuredClone(val));
        }
      }
    }
  };
  globalThis.fromUuidSync = uuid => actors.find(a => a.uuid === uuid) ?? null;
  globalThis.fromUuid = async uuid => actors.find(a => a.uuid === uuid) ?? null;
  return { clientStore, worldStore, messages, queries, notices };
}

test("W5.4a: recipient presets deduplicate actors, validate owners, and disclose disconnected recipients", async () => {
  const pOnline = { id: "p1", name: "Sam", isGM: false, active: true };
  const pOffline = { id: "p2", name: "Alex", isGM: false, active: false };
  const a1 = makeActor("a1", { name: "Agent One", owners: [pOnline] });
  const a2 = makeActor("a2", { name: "Agent Two", owners: [pOffline] });
  const a3 = makeActor("a3", { name: "Agent Three", owners: [] });
  setupWorld({ users: [{ id: "gc1", name: "GC", isGM: true, active: true }, pOnline, pOffline], actors: [a1, a2, a3] });

  const { resolveCheckRecipients } = await import("../module/apps/gc/request-check.mjs");
  const selected = resolveCheckRecipients({
    preset: "selected",
    selectedTokens: [{ actor: a1 }, { actor: a1 }, { actor: a2 }, { actor: a3 }]
  });
  assert.deepEqual(
    selected.recipients.map(r => r.uuid),
    ["Actor.a1", "Actor.a2", "Actor.a3"]
  );
  assert.deepEqual(selected.disconnected, ["Agent Two"]);
  assert.deepEqual(selected.unowned, ["Agent Three"]);

  const targeted = resolveCheckRecipients({
    preset: "targeted",
    targetedTokens: [{ actor: a2 }, { actor: a2 }]
  });
  assert.deepEqual(
    targeted.recipients.map(r => r.uuid),
    ["Actor.a2"]
  );
  assert.deepEqual(targeted.disconnected, ["Agent Two"]);
});

test("W5.4a: Opposed ties, Cooperative synergy cap +5 + uncapped crit bonus & crit-fail ruin, and passive rules", async () => {
  setupWorld();
  const {
    resolveOpposedRequest,
    resolveCooperativeRequest,
    passiveCheckPlan,
    suggestedRuleDC,
    checkPickerEntries,
    rememberAskedCheck
  } = await import("../module/apps/gc/request-check.mjs");

  // Opposed: equal results stand as a tie unless a winner is needed, then higher bonus, then d20 roll-off.
  assert.equal(
    resolveOpposedRequest({ total: 18, bonus: 6 }, { total: 18, bonus: 4 }, { breakTies: false }).outcome,
    "tie"
  );
  assert.equal(
    resolveOpposedRequest({ total: 18, bonus: 6 }, { total: 18, bonus: 4 }, { breakTies: true }).outcome,
    "first"
  );
  assert.equal(
    resolveOpposedRequest(
      { total: 18, bonus: 5 },
      { total: 18, bonus: 5 },
      { breakTies: true, rollOff: { first: 9, second: 15 } }
    ).outcome,
    "second"
  );

  // Cooperative (p.91): helper DC = max(15, leader - 10), synergy capped at +5, uncapped +1 per helper crit success.
  const coop = resolveCooperativeRequest({
    leaderResult: 28,
    helpers: [
      { total: 18, critical: true },
      { total: 20, critical: true },
      { total: 19 },
      { total: 18 },
      { total: 21 },
      { total: 22 }
    ]
  });
  assert.equal(coop.helperDC, 18);
  assert.equal(coop.synergy, 5);
  assert.equal(coop.unnamed, 2);
  assert.equal(coop.bonus, 7);
  assert.equal(coop.finalResult, 35);
  assert.equal(coop.ruined, false);

  // Any helper critical failure ruins the attempt.
  const ruined = resolveCooperativeRequest({
    leaderResult: 22,
    helpers: [
      { total: 20, critical: true },
      { total: 5, criticalFailure: true }
    ]
  });
  assert.equal(ruined.ruined, true);
  assert.equal(ruined.bonus, 0);
  assert.equal(ruined.finalResult, null);

  // Passive (p.89): blind roll, no action-die boost and no synergy bonus.
  const passive = passiveCheckPlan({ bonus: 6, modifier: 1, die: 10, boost: 4, synergy: 2 });
  assert.equal(passive.rollMode, "blindroll");
  assert.equal(passive.boostAllowed, false);
  assert.equal(passive.synergyAllowed, false);
  assert.equal(passive.effectiveBonus, 7);
  assert.equal(passive.total, 17);

  // Rule-based DCs only (never a generic TL formula), plus searchable picker & recents.
  assert.equal(suggestedRuleDC("medicine", "stabilize")?.dc, 15);
  assert.equal(suggestedRuleDC("notice", "awareness"), null);
  assert.equal(suggestedRuleDC("notice", "awareness", { method: "cooperative" })?.dc, 15);
  await rememberAskedCheck("medicine", "stabilize");
  const filtered = checkPickerEntries({ query: "stabilize" });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].recent, true);
});

test("W5.4a: client-secret DCs stay out of world/chat and answer authenticated GC-to-GC queries only", async () => {
  const gm1 = { id: "gc1", name: "GC 1", isGM: true, active: true };
  const player = { id: "p1", name: "Player", isGM: false, active: true };
  const a1 = makeActor("a1", { name: "Agent One", owners: [player], skills: { notice: { total: 5 } } });
  const env = setupWorld({ users: [gm1, player], actors: [a1] });

  const { registerGCClientSecrets, answerAdjudicationSecretQuery } =
    await import("../module/apps/gc/client-secrets.mjs");
  const { sealCheckRequestSecret, readCheckRequestSecret, gcRollRequestedCheck } =
    await import("../module/apps/gc/request-check.mjs");
  registerGCClientSecrets();

  const secretRef = await sealCheckRequestSecret("req1", { dc: 23, opposingBonus: 8 }, { revision: 1 });
  assert.equal(env.worldStore.size, 0);
  assert.equal(secretRef.operationId, "checkRequest:req1");
  assert.equal(secretRef.revision, 1);

  // Authorized GC reads locally.
  const local = await readCheckRequestSecret({ secretRef });
  assert.equal(local.status, "ok");
  assert.equal(local.payload.dc, 23);

  // Authenticated GC-to-GC query succeeds; non-GC and stale revision are rejected.
  const otherGM = { id: "gc2", isGM: true, active: true };
  assert.deepEqual(
    answerAdjudicationSecretQuery({ operationId: secretRef.operationId, revision: 1 }, { user: otherGM }),
    { dc: 23, opposingBonus: 8 }
  );
  assert.equal(
    answerAdjudicationSecretQuery({ operationId: secretRef.operationId, revision: 1 }, { user: player }),
    null
  );
  assert.equal(
    answerAdjudicationSecretQuery({ operationId: secretRef.operationId, revision: 2 }, { user: otherGM }),
    null
  );

  // GC-rolled passive check never leaks private DC into the whispered ChatMessage.
  const reqMsg = {
    author: gm1,
    flags: {
      spycraft2: {
        checkRequest: {
          id: "req1",
          skill: "notice",
          skillName: "Notice",
          mode: "passive",
          gcRollsOnly: true,
          actorUuids: [a1.uuid],
          secretRef
        }
      }
    }
  };
  const posted = await gcRollRequestedCheck(reqMsg, a1);
  assert.equal(posted.blind, true);
  assert.equal(posted.content.includes("23"), false);
  assert.equal(JSON.stringify(posted.flags).includes("23"), false);
  assert.equal(posted.flags.spycraft2.passiveNoBoost, true);
  assert.equal(posted.flags.spycraft2.passiveNoSynergy, true);
});

test("W5.4b: Directed Checks preselect uniquely eligible controlled tutor and detect interrupted benefits", async () => {
  const t1 = makeActor("t1", { name: "Tutor One", skills: { analysis: { ranks: 6 } } });
  const t2 = makeActor("t2", { name: "Tutor Two", skills: { analysis: { ranks: 5 } } });
  const novice = makeActor("n1", { name: "Novice", skills: { analysis: { ranks: 2 } } });
  t2.flags.spycraft2.directedBenefits = {
    b1: { id: "b1", task: "Authenticate pass", usedBy: "attempt-interrupted" },
    b2: { id: "b2", task: "Settled pass", usedBy: "ChatMessage.done1" }
  };
  setupWorld({ actors: [t1, t2, novice] });

  const { selectDirectedTutor, eligibleDirectedChecks, pendingDirectedReviews } =
    await import("../module/apps/directed-checks.mjs");

  // Uniquely eligible controlled tutor is preselected even if an ineligible token is also controlled.
  const controlledPick = selectDirectedTutor({
    actors: [t1, t2, novice],
    controlledTokens: [{ actor: t1 }, { actor: novice }]
  });
  assert.equal(controlledPick.preselected?.uuid, "Actor.t1");
  assert.equal(controlledPick.reason, "controlled");

  // Multiple controlled eligible tutors stay ambiguous.
  const ambiguous = selectDirectedTutor({
    actors: [t1, t2],
    controlledTokens: [{ actor: t1 }, { actor: t2 }]
  });
  assert.equal(ambiguous.preselected, null);
  assert.equal(ambiguous.reason, "ambiguous");

  // Sole eligible tutor is preselected automatically.
  const sole = selectDirectedTutor({ actors: [t1, novice], controlledTokens: [] });
  assert.equal(sole.preselected?.uuid, "Actor.t1");
  assert.equal(sole.reason, "sole-eligible");

  assert.deepEqual(eligibleDirectedChecks(t1), [["analysis:authenticate", "Analysis / Authenticate Check"]]);
  assert.deepEqual(eligibleDirectedChecks(novice), []);

  // Interruption recovery detects only unsettled reservations.
  const pending = pendingDirectedReviews([t1, t2, novice]);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].benefit.id, "b1");
});

test("W5.4c: Conflicts suggest map participants, hide secret picks in Play rows, and serialize with revisions", async () => {
  const gm1 = { id: "gc1", name: "GC 1", isGM: true, active: true };
  const car = makeActor("v1", { type: "vehicle", name: "Interceptor" });
  const agent = makeActor("a1", { type: "agent", name: "Runner" });
  setupWorld({ users: [gm1], actors: [car, agent] });

  const { startConflict, availableStrategies, chooseStrategy } = await import("../module/rules/gc/conflict.mjs");
  const { saveConflict, getConflicts } = await import("../module/apps/gc/state.mjs");
  const { suggestMapParticipants, conflictResumeState, conflictRows, commitTransition, answerCrashQuery } =
    await import("../module/apps/gc/conflicts.mjs");

  // Suggest confirmed map participants (controlled -> Predator, targeted -> Prey).
  const chaseSuggest = suggestMapParticipants({
    type: "chase",
    selectedTokens: [{ actor: car }],
    targetedTokens: [{ actor: agent }],
    tokens: [{ actor: car }, { actor: agent }]
  });
  assert.equal(chaseSuggest.predatorUuid, "Actor.v1");
  assert.equal(chaseSuggest.preyUuid, "Actor.a1");
  assert.equal(chaseSuggest.suggested, true);

  // Non-chase excludes vehicles from suggestions.
  const socialSuggest = suggestMapParticipants({
    type: "seduction",
    selectedTokens: [{ actor: car }],
    targetedTokens: [{ actor: agent }],
    tokens: [{ actor: car }, { actor: agent }]
  });
  assert.equal(socialSuggest.predatorUuid, "Actor.a1");
  assert.equal(socialSuggest.preyUuid, "");

  // Play row shows Round, Lead, stage, private-pick receipt count (zero secret values), alerts & exact next verb.
  const c0 = startConflict("chase", {
    name: "Docks Run",
    lead: 5,
    predator: { name: "Interceptor" },
    prey: { name: "Runner" }
  });
  await saveConflict("c1", c0);
  const strat = availableStrategies(c0, "predator").find(s => s.available && !s.confirm);
  const pickedOne = chooseStrategy(c0, "predator", strat.id);
  const firstCommit = await commitTransition("c1", { revision: 0, step: "strategies", round: 1, turns: 0 }, pickedOne);
  assert.equal(firstCommit.ran, true);
  assert.equal(firstCommit.conflict.revision, 1);

  const row1 = conflictRows().find(r => r.id === "c1");
  assert.equal(row1.revision, 1);
  assert.equal(row1.strategiesChosen, 1);
  assert.match(row1.rowSummary, /Round 1/);
  assert.match(row1.rowSummary, /Lead 5/);
  assert.match(row1.rowSummary, /1\/2 chosen/);
  assert.equal(row1.rowSummary.toLowerCase().includes(strat.name.toLowerCase()), false);
  assert.equal(row1.rowSummary.toLowerCase().includes(strat.id.toLowerCase()), false);
  assert.equal(row1.nextVerb, "Choose Prey Strategy");

  // Stale expected revision is refused on the lead GC.
  const stale = await commitTransition("c1", { revision: 0, step: "strategies", round: 1, turns: 0 }, pickedOne);
  assert.equal(stale.ran, false);
  assert.equal(stale.reason, "stale-revision");

  // Non-GC query caller is rejected.
  const nonGm = await answerCrashQuery({ id: "c1" }, { user: { id: "p1", isGM: false } });
  assert.match(nonGm.error, /Only a GC/);

  // Exact post-reconnect resume reflects pending crash / fuel alerts and exact next legal verb.
  const withFuel = { ...getConflicts().c1, pendingFuel: { round: 2, sides: ["predator"] } };
  const fuelResume = conflictResumeState(withFuel, { c1: withFuel }, "c1");
  assert.equal(fuelResume.stage, "pendingFuel");
  assert.equal(fuelResume.nextVerb, "Charge fuel");
  assert.ok(fuelResume.alerts.includes("Fuel pending"));

  const withCrash = { ...withFuel, pendingCrash: { side: "prey", note: "Crashed" } };
  const crashResume = conflictResumeState(withCrash, { c1: withCrash }, "c1");
  assert.equal(crashResume.stage, "pendingCrash");
  assert.equal(crashResume.nextVerb, "Resolve crash");
  assert.ok(crashResume.alerts.includes("Crash pending"));

  // Public pick receipts keep picksCount and Reveal Strategies accurate even when local secrets are absent.
  const sealedResume = conflictResumeState(c0, { c1: c0 }, "c1", {
    predatorStrategySubmitted: true,
    preyStrategySubmitted: true
  });
  assert.equal(sealedResume.picksCount, 2);
  assert.equal(sealedResume.nextVerb, "Reveal Strategies");
});

test("W5.4a–b pre-review fixes: secret request privacy, named-check rules, duplicate guard, actor filtering & synthetic tutors", async () => {
  const gm1 = { id: "gc1", name: "GC 1", isGM: true, active: true };
  const player = { id: "p1", name: "Player", isGM: false, active: true };
  const a1 = makeActor("a1", {
    name: "Agent One",
    owners: [player],
    skills: {
      notice: { total: 4, byAbility: { wis: 7 } },
      analysis: { ranks: 6, total: 8 }
    }
  });
  const aNoSkill = makeActor("a2", { name: "Untrained", owners: [player], skills: {} });
  const npc = makeActor("npc1", { type: "npc", name: "Guard" });
  const vehicle = makeActor("veh1", { type: "vehicle", name: "Sedan" });
  const synthA = { ...makeActor("dup", { name: "Token A", owners: [player] }), uuid: "Scene.s1.Token.t1.Actor.dup" };
  const synthB = { ...makeActor("dup", { name: "Token B", owners: [player] }), uuid: "Scene.s1.Token.t2.Actor.dup" };
  const env = setupWorld({ users: [gm1, player], actors: [a1, aNoSkill, npc, vehicle] });

  const { resolveCheckRecipients, answerCheckRequest, resolveCheckRequestOutcome, sealCheckRequestSecret } =
    await import("../module/apps/gc/request-check.mjs");
  const { selectDirectedTutor } = await import("../module/apps/directed-checks.mjs");

  // P2 #5: Mixed agent/NPC/vehicle selection filters to agents only by default.
  const mixed = resolveCheckRecipients({
    preset: "selected",
    selectedTokens: [{ actor: vehicle }, { actor: npc }, { actor: a1 }]
  });
  assert.deepEqual(
    mixed.recipients.map(r => r.uuid),
    ["Actor.a1"]
  );

  // P2 #6: Distinct synthetic actors sharing an actor ID stay distinct by UUID.
  const dupResolved = resolveCheckRecipients({
    preset: "individual",
    individualActors: [synthA, synthB]
  });
  assert.deepEqual(
    dupResolved.recipients.map(r => r.uuid),
    ["Scene.s1.Token.t1.Actor.dup", "Scene.s1.Token.t2.Actor.dup"]
  );

  // P2 #2 & #4: Named-check bonus calculation, ineligible actor refusal, and duplicate GC answer refusal.
  const secretReq = {
    id: "req-sec",
    author: gm1,
    whisper: ["gc1"],
    blind: true,
    flags: {
      spycraft2: {
        checkRequest: {
          id: "req-sec",
          skill: "notice",
          skillName: "Notice",
          checkId: "awareness",
          mode: "passive",
          gcRollsOnly: true,
          actorUuids: [a1.uuid, aNoSkill.uuid]
        }
      }
    }
  };
  env.messages.push(secretReq);

  const firstRoll = await answerCheckRequest(secretReq, a1);
  assert.equal(firstRoll.blind, true);
  assert.equal(firstRoll.flags.spycraft2.actionDiceAllowed, false);
  assert.deepEqual(firstRoll.whisper, ["gc1"]);
  // Uses named check's wis ability total (7) + d20 (12) = 19, not generic total (4).
  assert.equal(firstRoll.flags.spycraft2.effectiveTotal, 19);

  // Second answer for the same actor on the same request is refused.
  const duplicate = await answerCheckRequest(secretReq, a1);
  assert.equal(duplicate, false);

  // Actor with no total for the skill is refused cleanly.
  const missingSkill = await answerCheckRequest(secretReq, aNoSkill);
  assert.equal(missingSkill, false);

  // P2 #3: Cooperative & Opposed end-to-end resolution via resolveCheckRequestOutcome.
  const coopReq = {
    id: "req-coop",
    author: gm1,
    flags: {
      spycraft2: {
        checkRequest: {
          id: "req-coop",
          skill: "analysis",
          skillName: "Analysis",
          method: "cooperative",
          leaderUuid: a1.uuid,
          actorUuids: [a1.uuid, aNoSkill.uuid]
        }
      }
    }
  };
  const coopMessages = [
    coopReq,
    { flags: { spycraft2: { checkRequestId: "req-coop", actorUuid: a1.uuid, effectiveTotal: 25 } } },
    {
      flags: {
        spycraft2: { checkRequestId: "req-coop", actorUuid: aNoSkill.uuid, effectiveTotal: 20, criticalSuccess: true }
      }
    }
  ];
  const coopOutcome = await resolveCheckRequestOutcome(coopReq, { messages: coopMessages });
  assert.equal(coopOutcome.status, "resolved");
  assert.equal(coopOutcome.helperDC, 15);
  assert.equal(coopOutcome.bonus, 2);
  assert.equal(coopOutcome.finalResult, 27);

  const oppSecretRef = await sealCheckRequestSecret("req-opp", { opposingBonus: 6 }, { revision: 1 });
  const oppReq = {
    id: "req-opp",
    author: gm1,
    flags: {
      spycraft2: {
        checkRequest: {
          id: "req-opp",
          skill: "analysis",
          skillName: "Analysis",
          method: "opposed",
          breakTies: true,
          actorUuids: [a1.uuid],
          secretRef: oppSecretRef
        }
      }
    }
  };
  const oppMessages = [
    oppReq,
    {
      flags: {
        spycraft2: { checkRequestId: "req-opp", actorUuid: a1.uuid, rawTotal: 18, effectiveTotal: 18, naturalDie: 10 }
      }
    }
  ];
  // First total 18 (bonus 8) vs opposing total 18 (stored bonus 6) with breakTies: true -> first wins, method stays "opposed".
  const oppOutcome = await resolveCheckRequestOutcome(oppReq, { messages: oppMessages, opposingTotal: 18 });
  assert.equal(oppOutcome.status, "resolved");
  assert.equal(oppOutcome.method, "opposed");
  assert.equal(oppOutcome.resolutionMethod, "total-or-bonus");
  assert.equal(oppOutcome.outcome, "first");

  // Repeated Compare with stored opposingBonus reuses cached opposition roll instead of rerolling.
  let rollCount = 0;
  globalThis.Roll = class {
    constructor() {
      this.total = 10 + ++rollCount;
    }
    async evaluate() {
      return this;
    }
  };
  const [oppCached1, concurrent] = await Promise.all(
    [1, 2].map(() => resolveCheckRequestOutcome(oppReq, { messages: oppMessages }))
  );
  assert.deepEqual(concurrent, oppCached1);
  const oppCached2 = await resolveCheckRequestOutcome(oppReq, { messages: oppMessages });
  assert.equal(oppCached1.second.total, oppCached2.second.total);
  assert.equal(rollCount, 1);

  // Cooperative waits for pending helpers, honors fixed DC & prior synergy, and refuses passive+cooperative.
  const waitingCoop = await resolveCheckRequestOutcome(coopReq, { messages: [coopReq, coopMessages[1]] });
  assert.equal(waitingCoop.status, "waiting");
  assert.deepEqual(waitingCoop.pendingHelpers, [aNoSkill.uuid]);
  const fixedCoopReq = {
    ...coopReq,
    flags: { spycraft2: { checkRequest: { ...coopReq.flags.spycraft2.checkRequest, hasSetDC: true } } }
  };
  const fixedCoop = await resolveCheckRequestOutcome(fixedCoopReq, {
    messages: [
      fixedCoopReq,
      { flags: { spycraft2: { checkRequestId: "req-coop", actorUuid: a1.uuid, effectiveTotal: 35, synergy: 3 } } },
      { flags: { spycraft2: { checkRequestId: "req-coop", actorUuid: aNoSkill.uuid, effectiveTotal: 20 } } }
    ]
  });
  assert.equal(fixedCoop.helperDC, 15);
  assert.equal(fixedCoop.synergyGain, 0);
  assert.equal(fixedCoop.finalResult, 35);

  // External opposition with offline holder suspends instead of comparing 2 agents against each other.
  const offlineOppReq = {
    id: "req-off",
    author: gm1,
    flags: {
      spycraft2: {
        checkRequest: {
          id: "req-off",
          method: "opposed",
          externalOpposition: true,
          actorUuids: [a1.uuid, aNoSkill.uuid],
          secretRef: { operationId: "checkRequest:req-off", revision: 1, sealedBy: "offline-gc" }
        }
      }
    }
  };
  const offlineOpp = await resolveCheckRequestOutcome(offlineOppReq, {
    messages: [
      offlineOppReq,
      { flags: { spycraft2: { checkRequestId: "req-off", actorUuid: a1.uuid, effectiveTotal: 19 } } },
      { flags: { spycraft2: { checkRequestId: "req-off", actorUuid: aNoSkill.uuid, effectiveTotal: 15 } } }
    ]
  });
  assert.equal(offlineOpp.status, "waiting");
  assert.equal(offlineOpp.needsOpposingTotal, true);

  const passiveCoop = await resolveCheckRequestOutcome({
    id: "req-pc",
    author: gm1,
    flags: {
      spycraft2: { checkRequest: { id: "req-pc", mode: "passive", method: "cooperative", actorUuids: [a1.uuid] } }
    }
  });
  assert.equal(passiveCoop.status, "refused");

  // P2 #7: Controlled synthetic tutor absent from game.actors is merged into eligible pool and resolvable.
  const synthTutor = {
    ...makeActor("st1", { name: "Unlinked Tutor", skills: { analysis: { ranks: 5 } } }),
    uuid: "Scene.s1.Token.tok9.Actor.st1"
  };
  const tutorSel = selectDirectedTutor({ actors: [aNoSkill], controlledTokens: [{ actor: synthTutor }] });
  assert.equal(tutorSel.preselected?.uuid, synthTutor.uuid);
  assert.equal(tutorSel.reason, "controlled");
  assert.ok(tutorSel.eligible.some(a => a.uuid === synthTutor.uuid));
});
test("Secret cooperative cards use paid critical outcomes and respect the leader cap and helper limit", async t => {
  globalThis.Actor ??= class {};
  const { SpycraftActor } = await import("../module/documents/actor.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const { requestSkillCheck, gcRollRequestedCheck, resolveCheckRequestOutcome } =
    await import("../module/apps/gc/request-check.mjs");
  const player = { id: "p1", active: true };
  const actors = ["leader", "helper"].map(id =>
    Object.assign(makeActor(id, { owners: [player] }), {
      async update(data) {
        this.system.actionDice.value = data["system.actionDice.value"];
      }
    })
  );
  const [leader, helper] = actors;
  helper.syncRollErrorEffect = async () => null;
  const env = setupWorld({ users: [{ id: "gc1", isGM: true, active: true }, player], actors });
  for (const actor of actors) {
    Object.setPrototypeOf(actor, SpycraftActor.prototype);
    actor.system.actionDice = { value: 4, die: 4 };
  }
  leader.system.skillTotals.medicine = { total: 13, cap: 20 };
  CONFIG.SPYCRAFT.skills.medicine.checks[0].cooperative = { max: 1 };
  const input = {
    preset: "party",
    checkTarget: "medicine:first-aid",
    mode: "secret",
    method: "cooperative"
  };
  t.mock.method(systemDialog, "input", async () => input);
  assert.equal(await requestSkillCheck(), false);
  assert.equal(env.messages.length, 0);
  helper.system.skillTotals.medicine = { total: 2 };
  for (const succeeded of [true, false]) {
    const req = await requestSkillCheck();
    const lead = await gcRollRequestedCheck(req, leader);
    const original = Roll;
    globalThis.Roll = class extends original {
      async evaluate() {
        this.total = succeeded ? 20 : 1;
        return this;
      }
    };
    const card = await gcRollRequestedCheck(req, helper);
    globalThis.Roll = original;
    card.uuid = "ChatMessage." + card.id;
    card.update = async data => {
      card.flags.spycraft2 = data["flags.spycraft2"];
    };
    await helper.confirmCheckOutcome(card, { succeeded });
    await helper.activateCritical(card, {
      kind: succeeded ? "success" : "failure",
      baseCost: 1,
      effect: "Helper result",
      effectConfirmed: true,
      ...(succeeded ? {} : { opponentPaymentConfirmed: true, opponent: true, lineOfSight: true, payer: leader })
    });
    req.flags.spycraft2.checkRequest.actorUuids.push("Actor.excess");
    const result = await resolveCheckRequestOutcome(req, { messages: [lead, card] });
    assert.equal(result.ruined, !succeeded);
    assert.equal(result.bonus, succeeded ? 2 : 0);
    assert.equal(result.finalResult, succeeded ? 20 : null);
  }
  const { cultures } = (await import("../module/config.mjs")).SPYCRAFT.skills;
  CONFIG.SPYCRAFT.skills.cultures = cultures;
  Object.assign(input, {
    method: "highest",
    checkTarget: "cultures:" + cultures.checks[0].id,
    focus: "Northern America"
  });
  for (const actor of actors)
    actor.system.skillTotals.cultures = {
      focus: true,
      ranks: 8,
      totals: [{ ability: "int", total: actor === leader ? 13 : 12 }],
      cap: 40,
      threat: 20
    };
  helper.system.focusTotals = { cultures: [input.focus] };
  const team = await requestSkillCheck();
  assert.deepEqual(team.flags.spycraft2.checkRequest.actorUuids, [helper.uuid]);
});
