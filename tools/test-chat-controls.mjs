import test from "node:test";
import assert from "node:assert/strict";

/* Minimal DOM and Foundry stand-ins: enough to lay the buttons out and click them. */
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.listeners = {};
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }
  setAttribute(name, value) {
    (this.attributes ??= {})[name] = String(value);
  }
  querySelector(selector) {
    return selector === ".message-content" ? (this.content ??= new Element("div")) : null;
  }
}
globalThis.document = { createElement: tag => new Element(tag) };
// A Pointman teammate this user also owns, so Generous has a donor unless a test takes it away.
const pointman = { type: "agent", uuid: "Actor.p", isOwner: true, system: { coreClassIds: ["pointman"] } };
globalThis.game = { user: { isGM: false }, actors: [pointman] };
let actor;
globalThis.fromUuidSync = () => actor;

await import("../module/rolls/index.mjs");
const { renderCheckControls } = await import("../module/apps/chat-controls.mjs");
const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");

const makeActor = (overrides = {}) => ({
  type: "agent",
  uuid: "Actor.a",
  isOwner: true,
  flags: {},
  system: { classLevels: {}, activeFeatNames: [], resourceUses: {} },
  limitedUseStatus: [],
  calls: [],
  ...Object.fromEntries(
    [
      "boostCheck",
      "boostWithGenerous",
      "finishCheck",
      "markCheckHappy",
      "withdrawWaitingBoosts",
      "reopenCheck",
      "askReopen",
      "declineReopen",
      "rerollCheck",
      "confirmCheckOutcome",
      "activateCritical",
      "useCunningPlan",
      "useManualAdjustment",
      "applyRestraintEscape",
      "confirmRestraintEscapeMove",
      "reviewRestraintRelease",
      "resolveUnnerving",
      "useStrut"
    ].map(name => [
      name,
      function (...args) {
        this.calls.push([name, ...args]);
      }
    ])
  ),
  ...overrides
});
const message = (check, overrides = {}) => ({
  id: "msg",
  isAuthor: true,
  blind: false,
  flags: { spycraft2: { actorUuid: "Actor.a", rawTotal: 14, checkKind: "skill", checkMethod: "roll", ...check } },
  ...overrides
});
const labels = (msg, user = game.user) =>
  rollPipeline
    .chatControls({ message: msg, check: msg.flags.spycraft2, actor, user, checkKind: msg.flags.spycraft2.checkKind })
    .map(c => `${c.placement}:${c.label}`);

test("cover interception never offers a second manual shot count, including a stale direct invocation", async () => {
  const { countFireActionHits } = await import("../module/apps/combat-actions.mjs");
  actor = makeActor();
  const check = { checkKind: "attack", attackContext: { fireAction: { action: "burst" } } };
  const offered = extra => labels(message({ ...check, ...extra })).some(label => label.includes("Count the shots"));
  assert.equal(offered({}), true);
  for (const extra of [
    { coverAwaiting: { id: "cover-review" } },
    { attackResolution: { hitsCover: true, hit: true } },
    { attackResolution: { hit: false } }
  ]) {
    assert.equal(offered(extra), false);
    assert.equal(await countFireActionHits(message({ ...check, ...extra })), null);
  }
});

test("a critical request confirms the named actor's activation on its source card", async () => {
  const { requestCriticalReview } = await import("../module/apps/gc/npc-card-dice.mjs");
  const previous = { foundry: globalThis.foundry, users: game.users };
  globalThis.foundry = { utils: { randomID: () => "critical-request" } };
  game.users = { activeGM: { query: async () => ({ value: true }) } };
  const msg = message({ threatConfirmed: true, effectiveTotal: 25 });
  msg.update = async patch => {
    // The request replaces any earlier one whole ("==" where the core's own operator is not there).
    const whole = patch["flags.spycraft2.==criticalRequest"];
    if (whole) msg.flags.spycraft2.criticalRequest = whole;
  };
  // An earlier request that ended leaves nothing on the new one.
  msg.flags.spycraft2.criticalRequest = { id: "old", state: "failed", reason: "old reason", endedBy: "expired" };
  try {
    const result = await requestCriticalReview(msg, { name: "Paying agent", uuid: "Actor.a" });
    assert.match(result.cardStatus, /GC activated Paying agent's critical/);
    assert.equal(msg.flags.spycraft2.criticalRequest.id, "critical-request");
    assert.equal(msg.flags.spycraft2.criticalRequest.endedBy, undefined);
    assert.equal(msg.flags.spycraft2.criticalRequest.reason, undefined);
  } finally {
    globalThis.foundry = previous.foundry;
    game.users = previous.users;
  }
});

test("a thrown critical damage roll retains its activation and source control for review", async () => {
  actor = makeActor({
    rollDamage: async () => {
      throw TypeError("Damage roll failed");
    }
  });
  const msg = message({
    checkKind: "attack",
    weaponUuid: "Item.weapon",
    effectiveTotal: 25,
    successConfirmed: true,
    criticalSuccess: true,
    criticalActivation: { baseCost: 1, cost: 1 },
    attackResolution: { targetUuid: "Actor.target", hit: true, hits: 1 }
  });
  const controls = () =>
    rollPipeline.chatControls({
      message: msg,
      check: msg.flags.spycraft2,
      actor,
      user: game.user,
      checkKind: "attack"
    });
  const control = controls().find(c => c.key === "rollDamage");
  assert.ok(control);
  await assert.rejects(control.run(), /Damage roll failed/);
  assert.equal(msg.flags.spycraft2.criticalSuccess, true);
  assert.ok(controls().find(c => c.key === "rollDamage"));
});

test("a player's boost during an error decision is offered and waits for the GC, with no decline checkbox", () => {
  actor = makeActor({ system: { actionDice: { value: 3, die: 4 }, activeFeatNames: [] } });
  const msg = message({ errorConfirmed: true, naturalDie: 1, error: 1, effectiveTotal: 3 });
  const controls = user => rollPipeline.chatControls({ message: msg, check: msg.flags.spycraft2, actor, user });
  const boost = controls({ isGM: false }).find(c => c.label === "Spend action dice…");
  assert.equal(boost.disabled, undefined);
  assert.match(boost.hint, /opponents first decide/);
  assert.equal(
    controls({ isGM: false }).some(c => c.label === "Generous teammate die"),
    false
  );
  assert.equal(controls({ isGM: true }).find(c => c.label === "Spend action dice…").disabled, undefined);
  msg.flags.spycraft2.errorActivationDeclined = true;
  assert.equal(controls({ isGM: false }).find(c => c.label === "Spend action dice…")?.disabled, undefined);
});

test("startup next-step discovery finds a player's incoming Defense without ownership of the attack", async t => {
  const { primaryCardStep } = await import("../module/apps/chat-controls.mjs");
  const prior = globalThis.fromUuidSync;
  t.after(() => {
    globalThis.fromUuidSync = prior;
  });
  const source = makeActor({ isOwner: false, name: "Attacker" });
  const target = makeActor({ uuid: "Actor.defender", name: "Defender" });
  globalThis.fromUuidSync = uuid => (uuid === target.uuid ? target : source);
  const attack = message(
    { checkKind: "attack", effectiveTotal: 18, attackContext: { targetActorUuid: target.uuid } },
    { isAuthor: false }
  );
  assert.match(primaryCardStep(attack, game.user), /(?:Send Defense|Adjust Defense for Defender)/);
  attack.flags.spycraft2.incomingDefense = { targetUuid: target.uuid, total: 20 };
  assert.equal(primaryCardStep(attack, game.user), null, "a Defense already sent does not wait on its player");
  delete attack.flags.spycraft2.incomingDefense;
  attack.flags.spycraft2.secretFromPlayer = true;
  assert.equal(primaryCardStep(attack, game.user), null);
  delete attack.flags.spycraft2.secretFromPlayer;
  attack.isContentVisible = false;
  assert.equal(primaryCardStep(attack, game.user), null);
});

test("an automatic origin Resource with no check total offers only delivery and can finish an interrupted receipt", async () => {
  const { localizedLabel } = await import("../module/apps/chat-controls.mjs");
  actor = makeActor();
  const attempt = { id: "a", epoch: "mission", requestAbility: "requestPrivileged", freePick: true, automatic: true };
  actor.system.missionReserves = { epoch: "mission", attempts: { a: attempt } };
  const msg = message({
    rawTotal: undefined,
    checkKind: "request",
    actionDiceAllowed: false,
    requestBenefit: { id: "requestPrivileged", source: { freePick: true, automatic: true } },
    gearAttempt: { id: "a", epoch: "mission" }
  });
  assert.deepEqual(labels(msg), ["card:Resolve delivery"]);
  const controls = rollPipeline.chatControls({
    message: msg,
    check: msg.flags.spycraft2,
    actor,
    user: game.user,
    checkKind: "request"
  });
  assert.equal(controls[0].emphasis, "primary");
  assert.equal(
    localizedLabel(controls[0], {
      has: key => key === "SPYCRAFT.RollControl.ResolveDelivery",
      localize: () => "Translated delivery"
    }),
    "Translated delivery"
  );
  await controls[0].run();
  assert.equal(actor.calls[0][0], "finishCheck");
  msg.flags.spycraft2.resolved = true;
  msg.flags.spycraft2.gearAttempt.settlement = { id: "settlement", version: 2, stage: "rolling" };
  assert.deepEqual(labels(msg), ["content:Complete acquisition record"]);
  attempt.settlementId = "settlement";
  assert.deepEqual(labels(msg), []);
  delete attempt.settlementId;
  actor.isOwner = false;
  assert.deepEqual(labels(msg), []);
  actor.isOwner = true;
  msg.flags.spycraft2.requestBenefit = { id: "requestPrivileged" };
  assert.deepEqual(labels(msg), []);
});

test("an open check offers boosting and resolution, in one row under the card", () => {
  actor = makeActor();
  assert.deepEqual(labels(message({})), [
    "card:Spend 1 action die (+1d4)",
    "card:Generous teammate die",
    "card:Compare with an opposing check",
    "card:I'm done"
  ]);
  assert.deepEqual(labels(message({ generousBoost: { id: "g" } })), [
    "card:Spend 1 action die (+1d4)",
    "card:Compare with an opposing check",
    "card:I'm done"
  ]);
  assert.deepEqual(labels(message({ actionDiceAllowed: false })), [
    "card:Compare with an opposing check",
    "card:Finish"
  ]);
  // Taking 10 or 20 is not allowed on an opposed check, and a settled comparison is not offered again.
  assert.deepEqual(labels(message({ actionDiceAllowed: false, checkMethod: "take10" })), ["card:Finish"]);
  assert.deepEqual(labels(message({ actionDiceAllowed: false, opposed: { outcome: "won", total: 12 } })), [
    "card:Finish"
  ]);
});

test("a Finish-only card has the same next step in rendered controls and startup discovery", async () => {
  const { primaryCardStep } = await import("../module/apps/chat-controls.mjs");
  actor = makeActor();
  const msg = message({ actionDiceAllowed: false, checkMethod: "take10" });
  assert.equal(primaryCardStep(msg, game.user), "Finish");
  const html = new Element("li");
  renderCheckControls(msg, html);
  assert.equal(html.children[0].children.length, 1);
  assert.equal(html.children[0].children[0].className, "sc2-primary-action");
  assert.equal(html.children[0].children[0].textContent, "Finish");
  assert.equal(primaryCardStep(message({}), game.user), null, "multiple optional actions still need a choice");
});

test("a closed acquisition retains its completion control while delivery or the actor receipt is incomplete", () => {
  actor = makeActor({ system: { missionReserves: { epoch: "mission", attempts: { a: {} } } } });
  const receipt = { id: "receipt", epoch: "mission", attemptId: "a", stage: "rolling" };
  const msg = message({ resolved: true, gearAttempt: { id: "a", settlement: receipt } });
  assert.deepEqual(labels(msg), ["content:Complete acquisition record"]);
  receipt.stage = "complete";
  assert.deepEqual(labels(msg), ["content:Complete acquisition record"]);
  actor.system.missionReserves.attempts.a.settlementId = "receipt";
  assert.deepEqual(labels(msg), []);
});

test("confirmation, critical activation and a required bonus die appear in their fixed positions", () => {
  actor = makeActor();
  const got = labels(message({ naturalDie: 20, threat: 20, threatConfirmed: true, requiredBonusPoolId: "pool" }));
  assert.deepEqual(got, [
    "card:Spend required class bonus die",
    "card:Ask GC to activate critical success",
    "card:Spend 1 action die (+1d4)",
    "card:Generous teammate die",
    "card:Compare with an opposing check",
    "card:Confirm result",
    "card:I'm done"
  ]);
  // Once the critical is activated, or the required die is spent, those buttons go.
  const after = labels(
    message({
      naturalDie: 20,
      threat: 20,
      threatConfirmed: true,
      criticalSuccess: true,
      requiredBonusPoolId: "pool",
      requiredBonusSpent: true
    })
  );
  assert.equal(
    after.some(label => label.startsWith("card:Activate critical")),
    false
  );
  // An agent's error is the GC's to activate and pay for: the player who rolled is not offered it.
  const error = message({ naturalDie: 1, errorConfirmed: true });
  assert.equal(
    labels(error).some(label => label.startsWith("card:Activate critical")),
    false
  );
  assert.equal(labels(error, { isGM: true }).includes("card:Activate critical failure… (an opponent pays)"), true);
  assert.equal(after.includes("card:Spend required class bonus die"), false);
});

test("an empty pool allows a paid critical while a zero-cost laser effect remains available", () => {
  actor = makeActor({ system: { actionDice: { value: 0 }, activeFeatNames: [] } });
  const controls = patch =>
    rollPipeline.chatControls({
      actor,
      user: { isGM: true },
      message: message(patch),
      check: message(patch).flags.spycraft2,
      checkKind: "attack"
    });
  const patch = { checkKind: "attack", threatConfirmed: true };
  const paid = controls(patch).find(control => control.label.includes("Activate critical"));
  assert.equal(paid.disabled, undefined);
  const free = controls({ ...patch, attackContext: { damageType: "laser" } }).find(control =>
    control.label.includes("Activate critical")
  );
  assert.equal(free.disabled, undefined);
});

test("a reroll is offered only for a rolled check with an eligible ability left", () => {
  actor = makeActor({ limitedUseStatus: [{ id: "x", remaining: 0 }] });
  assert.equal(labels(message({})).includes("card:Reroll with ability"), false);
  assert.equal(labels(message({ checkMethod: "take10" })).includes("card:Reroll with ability"), false);
});

test("someone who neither rolled the check nor runs the game gets none of the outcome buttons", () => {
  actor = makeActor();
  assert.deepEqual(labels(message({}, { isAuthor: false })), []);
  assert.equal(labels(message({}, { isAuthor: false }), { isGM: true }).length, 4);
  assert.deepEqual(labels(message({ rawTotal: undefined })), []);
});

test("a resolved check shows only what is left to complete, inside the message body", () => {
  actor = makeActor({ system: { classLevels: {}, activeFeatNames: [], missionReserves: { attempts: { a1: {} } } } });
  assert.deepEqual(labels(message({ resolved: true })), []);
  const acquisition = { resolved: true, gearAttempt: { id: "a1", settlement: { id: "s1" } } };
  assert.deepEqual(labels(message(acquisition)), ["content:Complete acquisition record"]);
  actor.system.missionReserves.attempts.a1.settlementId = "s1";
  assert.deepEqual(labels(message(acquisition)), []);
  assert.deepEqual(labels(message({ ...acquisition, superseded: true })), []);
});

test("a resolved grapple escape walks through benefit, movement and GC review", () => {
  const escape = { resolved: true, restraintEscape: { sourceSnapshot: {} }, successConfirmed: true };
  actor = makeActor();
  assert.deepEqual(labels(message(escape)), ["content:Apply grapple escape benefit"]);
  assert.deepEqual(labels(message({ ...escape, successConfirmed: false })), []);
  actor = makeActor({ flags: { spycraft2: { restraintReleases: { msg: { movement: { state: "required" } } } } } });
  assert.deepEqual(labels(message(escape)), ["content:Confirm escape movement"]);
  actor = makeActor({
    system: { classLevels: {}, activeFeatNames: [], restraintReleaseReview: { needsReview: true, id: "msg" } }
  });
  assert.deepEqual(labels(message(escape)), []);
  assert.deepEqual(labels(message(escape), { isGM: true }), ["content:GC review grapple release"]);
  // An escape check never falls through to the acquisition button.
  assert.deepEqual(
    labels(message({ ...escape, successConfirmed: false, gearAttempt: { id: "a", settlement: { id: "s" } } })),
    []
  );
});

test("a button with a hint shows its short label and carries the full wording as its name and tooltip", () => {
  actor = makeActor();
  const response = rollPipeline.chatControls;
  rollPipeline.chatControls = () => [
    { id: "x", label: "Short", hint: "The full wording of this step", run() {}, placement: "card" },
    { id: "y", label: "Plain words", run() {}, placement: "card" }
  ];
  try {
    const html = new Element("li");
    renderCheckControls(message({}), html);
    const [short, plain] = html.children[0].children;
    assert.equal(short.textContent, "Short");
    // The name holds the words on the face; a button with no fuller wording gets no tooltip repeating it.
    assert.equal(short.attributes["aria-label"], "Short: The full wording of this step");
    assert.equal(short.attributes["data-tooltip"], "The full wording of this step");
    assert.equal(plain.attributes?.["data-tooltip"], undefined);
    assert.equal(plain.attributes?.["aria-label"], undefined);
  } finally {
    rollPipeline.chatControls = response;
  }
});

test("the chat hook lays buttons out by placement and runs them once per click", async () => {
  actor = makeActor();
  const html = new Element("li"),
    msg = message({});
  renderCheckControls(msg, html);
  assert.equal(html.children.length, 1);
  const row = html.children[0];
  assert.equal(row.className, "spycraft2 roll-controls");
  assert.deepEqual(
    row.children.map(b => b.textContent),
    ["Spend 1 action die (+1d4)", "Generous teammate die", "Compare with an opposing check", "I'm done"]
  );
  assert.deepEqual(
    row.children.map(b => b.dataset.rollControl),
    ["quickBoostControl", "generousControl", "opposedCheckControl", "finishControl"]
  );
  const finish = row.children[3];
  // Its accessible name starts with the visible label, then says what the button does.
  assert.match(finish.attributes?.["aria-label"] ?? "", /^I'm done: Tell the GC/);
  assert.equal(finish.textContent, "I'm done");
  await finish.listeners.click();
  assert.deepEqual(actor.calls, [["markCheckHappy", msg, true]]);
  assert.equal(finish.disabled, false);

  // Body placement goes inside the message content, not under the card.
  actor = makeActor({ system: { classLevels: {}, activeFeatNames: [], missionReserves: { attempts: {} } } });
  const resolved = new Element("li");
  renderCheckControls(message({ resolved: true, gearAttempt: { id: "a1", settlement: { id: "s1" } } }), resolved);
  assert.equal(resolved.children.length, 0);
  assert.deepEqual(
    resolved.content.children[0].children.map(b => b.textContent),
    ["Complete acquisition record"]
  );

  // Other people's characters get nothing (a secret roll's own controls are tested below).
  actor = makeActor({ isOwner: false });
  const foreign = new Element("li");
  renderCheckControls(message({}), foreign);
  assert.equal(foreign.children.length, 0);
});

test("one-click boost, Generous and NPC cards: only buttons that can work are shown", () => {
  // One ordinary die with nothing to choose: spent in one click, with the die named.
  actor = makeActor({ system: { classLevels: {}, activeFeatNames: [], actionDice: { value: 2, die: 6 } } });
  const quick = labels(message({}));
  assert.equal(quick[0], "card:Spend 1 action die (+1d6)");
  rollPipeline
    .chatControls({ message: message({}), check: message({}).flags.spycraft2, actor, user: game.user })
    .find(c => c.id === "quickBoostControl")
    .run();
  // A press on the card revalidates and requires affordability (never overriding at 0 dice).
  assert.deepEqual(actor.calls[0].slice(2), [
    { count: 1, bonusPoolId: "", openingRound: false, calculating: false, rollId: "roll-0", requireAffordable: true }
  ]);
  // A Counterterrorist's die doubles in the opening round: the button names both dice it will roll.
  const savedCombat = game.combat;
  game.combat = { started: true, round: 1 };
  actor = makeActor({
    system: {
      classLevels: {},
      activeFeatNames: [],
      coreClassIds: ["counterterrorist"],
      actionDice: { value: 2, die: 4 }
    }
  });
  assert.equal(labels(message({ checkKind: "save" }))[0], "card:Spend 1 action die (+2d4)");
  game.combat = savedCombat;
  // No action dice left: 1-click button stays visible disabled with reason (never an override at 0 dice).
  actor = makeActor();
  const emptyQuick = rollPipeline
    .chatControls({ message: message({}), check: message({}).flags.spycraft2, actor, user: game.user })
    .find(c => c.id === "quickBoostControl");
  assert.match(emptyQuick?.disabled ?? "", /No action dice left/);
  // No Pointman in the party: no Generous.
  game.actors = [];
  assert.equal(labels(message({})).includes("card:Generous teammate die"), false);
  game.actors = [pointman];
  // An NPC has no action dice of its own.
  actor = makeActor({ type: "npc" });
  assert.deepEqual(labels(message({})), ["card:Compare with an opposing check", "card:I'm done"]);
});

test("the GC spends the session pool from an NPC's card; the NPC's own threat is not offered to agents' wallets", () => {
  actor = makeActor({ type: "npc", system: { classLevels: {}, activeFeatNames: [], npcType: "standard" } });
  const gc = { isGM: true };
  assert.deepEqual(labels(message({ checkKind: "attack" }), gc).slice(0, 1), ["card:GC boost (+1d4)"]);
  const threat = labels(message({ checkKind: "attack", threatConfirmed: true }), gc);
  assert.deepEqual(threat.slice(0, 2), ["card:Activate threat… (GC dice)", "card:GC boost (+1d4)"]);
  // A standard NPC without treacherous may not activate it: the button is shown disabled with the reason (p.452).
  const threatCard = message({ checkKind: "attack", threatConfirmed: true });
  const activate = rollPipeline
    .chatControls({ message: threatCard, check: threatCard.flags.spycraft2, actor, user: gc, checkKind: "attack" })
    .find(c => c.label === "Activate threat… (GC dice)");
  assert.match(activate.disabled, /treacherous/);
  const declined = message({ checkKind: "attack", threatConfirmed: true, criticalDeclined: { cost: 1 } });
  assert.equal(
    labels(declined, gc).some(label => label.includes("Activate")),
    false,
    "a recorded decline cannot reopen Activate through the shortcut"
  );
  const miss = message({ checkKind: "attack", errorConfirmed: true });
  const missStep = rollPipeline
    .chatControls({ message: miss, check: miss.flags.spycraft2, actor, user: gc, checkKind: "attack" })
    .find(control => control.label.includes("Activate critical miss"));
  assert.equal(missStep.emphasis, "primary", "the Console's card step can reach an available critical-miss activation");
  assert.equal(
    threat.some(label => label.startsWith("card:Activate critical")),
    false
  );
  // An NPC's error is still activated by its opponents through the usual dialog.
  assert.equal(
    labels(message({ errorConfirmed: true }), gc).includes("card:Activate critical failure… (an opponent pays)"),
    true
  );
  // Players never see the GC's buttons.
  assert.equal(labels(message({ checkKind: "attack" })).includes("card:GC boost (+1d4)"), false);
  // An NPC skill roll is posted as a plain check naming the skill.
  assert.equal(labels(message({ checkKind: "check", npcSkill: "notice" }), gc).includes("card:GC boost (+1d4)"), true);
  // An activated critical failure cannot be boosted.
  assert.equal(
    labels(message({ checkKind: "attack", errorConfirmed: true, criticalFailure: true }), gc).includes(
      "card:GC boost (+1d4)"
    ),
    false
  );
});

test("an attack waiting to be resolved does not offer to close its outcome", () => {
  actor = makeActor();
  const attack = { checkKind: "attack" };
  const done = "card:I'm done";
  assert.equal(labels(message(attack)).includes(done), false);
  assert.equal(
    labels(message({ ...attack, attackResolution: { hit: true }, successConfirmed: true })).includes(done),
    true
  );
  // Strafe has no single Defense to resolve against.
  assert.equal(
    labels(message({ ...attack, attackContext: { fireAction: { action: "strafe" } } })).includes(done),
    true
  );
});

test("a row puts the primary step first and quiet steps last, styled to match", async () => {
  const { byEmphasis } = await import("../module/apps/chat-controls.mjs");
  const order = byEmphasis([
    { label: "a" },
    { label: "close", emphasis: "quiet" },
    { label: "b" },
    { label: "next", emphasis: "primary" }
  ]).map(c => c.label);
  assert.deepEqual(order, ["next", "a", "b", "close"]);
  actor = makeActor();
  const html = new Element("li");
  renderCheckControls(message({}), html);
  const finish = html.children[0].children.at(-1);
  assert.equal(finish.className, "sc2-quiet-action");
});

test("button text is translated by contributor id and falls back to the contributor's own label", async () => {
  const { localizedLabel } = await import("../module/apps/chat-controls.mjs");
  const { readFile } = await import("node:fs/promises");
  const strings = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8")).SPYCRAFT.RollControl;
  const i18n = { has: key => key === "SPYCRAFT.RollControl.finishControl", localize: () => "Résolu" };
  assert.equal(localizedLabel({ id: "finishControl", label: "Finish" }, i18n), "Résolu");
  assert.equal(
    localizedLabel({ id: "restraintEscapeControl", label: "Apply grapple escape benefit" }, i18n),
    "Apply grapple escape benefit"
  );
  assert.equal(localizedLabel({ id: "finishControl", label: "Finish" }, undefined), "Finish");
  // Every fixed-label button has an English entry that matches what the contributor supplies.
  actor = makeActor();
  const shown = Object.fromEntries(
    rollPipeline
      .chatControls({
        message: message({ naturalDie: 20, threat: 20, threatConfirmed: true, requiredBonusPoolId: "p" }),
        check: message({ naturalDie: 20, threat: 20, threatConfirmed: true, requiredBonusPoolId: "p" }).flags.spycraft2,
        actor,
        user: game.user,
        checkKind: "skill"
      })
      .map(c => [c.labelKey?.split(".").at(-1) ?? c.id, c.label])
  );
  // A button whose text depends on the check (which critical, which dice) is written with loc in the source instead.
  const varies = new Set(["criticalControl", "quickBoostControl", "boostControl", "gcNpcDiceControl"]);
  for (const [id, label] of Object.entries(shown)) if (!varies.has(id)) assert.equal(strings[id], label, id);
});

test("a check posted in another language has its notes written again for the viewer", async () => {
  const { viewerFlavor, checkFlavor } = await import("../module/rules/outcomes.mjs");
  const check = {
    lang: "fr",
    baseFlavor: "Escalade",
    checkMethod: "roll",
    error: 1,
    threat: 20,
    successConfirmed: true
  };
  assert.equal(viewerFlavor(check, "fr"), null, "the same language: the posted text serves");
  assert.equal(viewerFlavor({ ...check, lang: undefined }, "en"), null, "older cards carry no language");
  assert.equal(viewerFlavor(check, "en"), checkFlavor(check));
  assert.match(viewerFlavor(check, "en"), /^Escalade<br>.*Succeeded\./);
});

test("a damage card stops offering boosts once its damage is applied", () => {
  actor = makeActor({ system: { classLevels: {}, activeFeatNames: [], actionDice: { value: 2, die: 4 } } });
  const before = labels(message({ checkKind: "damage" }));
  assert.ok(before.some(label => label.includes("Spend 1 action die")));
  const after = labels(message({ checkKind: "damage", damageApplied: [{ targetUuid: "Actor.t" }] }));
  assert.equal(
    after.some(label => /Boost|Spend 1 action die|Generous/.test(label)),
    false
  );
});

test("a card shortcut presses the newest enabled matching button, skipping cards without one", async () => {
  const { newestCardButton } = await import("../module/apps/keybindings.mjs");
  const card = buttons => ({ querySelectorAll: () => buttons });
  const old = { disabled: false, name: "old" },
    spent = { disabled: true, name: "spent" };
  const root = { querySelectorAll: () => [card([old]), card([spent]), card([])] };
  assert.equal(newestCardButton(root, "button"), old);
  assert.equal(newestCardButton({ querySelectorAll: () => [] }, "button"), null);
});

test("the console's next step presses only the acting combatant's newest card and says which", async () => {
  const { pressActorCard } = await import("../module/apps/keybindings.mjs");
  const pressed = [];
  const button = name => ({ disabled: false, textContent: name, click: () => pressed.push(name) });
  const card = (id, buttons) => ({ dataset: { messageId: id }, querySelectorAll: () => buttons });
  const cards = [card("g1", [button("Roll damage")]), card("p1", [button("Apply")]), card("g2", [])];
  const speakers = { g1: { actor: "guard", token: "t1" }, p1: { actor: "agent", token: "t9" }, g2: { token: "t1" } };
  const previous = { document: globalThis.document, game: globalThis.game, ui: globalThis.ui };
  const notes = [];
  globalThis.document = { querySelector: () => ({ querySelectorAll: () => cards }) };
  globalThis.game = { messages: { get: id => ({ speaker: speakers[id] }) } };
  globalThis.ui = { notifications: { info: message => notes.push(message) }, chat: {} };
  try {
    const guard = { name: "Guard (Rook)", tokenId: "t1", actor: { id: "guard" } };
    // Its newest card has no step left, so an older card's step is not pressed a second time.
    assert.equal(pressActorCard(guard, "button"), false);
    assert.deepEqual(pressed, []);
    notes.length = 0;
    cards.pop();
    assert.equal(pressActorCard(guard, "button"), true);
    assert.deepEqual(pressed, ["Roll damage"], "the agent's newer card is passed over");
    assert.deepEqual(notes, ["Pressed “Roll damage” on Guard (Rook)’s card."]);
    assert.equal(pressActorCard({ name: "Driver", tokenId: "t5", actor: { id: "driver" } }, "button"), false);
    assert.equal(notes.at(-1), "No card of Driver is waiting for a next step.");
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("card shortcuts share a timeline, prioritize saves and Apply, and apply burst hits in order", async () => {
  const { pressNextStep, pressNewestCard, pressActorCard, noteAnnouncedCard } =
    await import("../module/apps/keybindings.mjs");
  const previous = { document, game, ui: globalThis.ui, fromUuidSync: globalThis.fromUuidSync };
  const pressed = [],
    messages = new Map();
  const gm = { id: "gc", isGM: true },
    player = { id: "player", isGM: false, active: true };
  const card = (id, timestamp, check = {}, author = gm, speaker = { actor: "guard" }, label = id) => {
    messages.set(id, { id, uuid: `ChatMessage.${id}`, timestamp, author, speaker, flags: { spycraft2: check } });
    const button = {
      disabled: false,
      dataset: {
        ...(check.gcStep ? { gcStep: "true" } : {}),
        ...(check.gcOptional ? { gcOptional: "true" } : {}),
        ...(check.playerFirstActor ? { playerFirstActor: check.playerFirstActor } : {})
      },
      closest: () => element,
      textContent: label,
      classList: { contains: () => true },
      click: () => pressed.push(id)
    };
    const element = {
      dataset: { messageId: id },
      querySelector: () => null,
      // Only a card marked as holding a GC-only step answers the GC-step query.
      querySelectorAll: selector =>
        selector.includes("targetCheckDefense") || (selector.includes("data-gc-step") && !check.gcStep) ? [] : [button]
    };
    return element;
  };
  let sidebar = [],
    popout = [];
  const guard = { id: "guard-turn", name: "Guard", actor: { id: "guard", isOwner: true } };
  globalThis.document = { querySelector: () => ({ querySelectorAll: () => sidebar }) };
  globalThis.ui = { notifications: { info() {} }, chat: { popout: { element: { querySelectorAll: () => popout } } } };
  globalThis.game = {
    user: gm,
    actors: [],
    users: [],
    messages,
    combat: { id: "fight", round: 1, started: true, combatant: guard }
  };
  globalThis.fromUuidSync = () => ({ isOwner: true });
  noteAnnouncedCard(null);
  try {
    const old = card("old", 1),
      latest = card("latest", 8);
    sidebar = [old, latest];
    popout = [old];
    assert.equal(pressNewestCard("button"), true);
    assert.equal(pressed.pop(), "latest", "an older popout does not beat the newer sidebar card");
    const save1 = card("save1", 3, { damageSave: {}, actorUuid: "Actor.a" });
    const save2 = card("save2", 6, { pendingSave: {}, actorUuid: "Actor.a" });
    sidebar = [old, save1, latest];
    popout = [save2];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "save2", "the newest owed save precedes the acting NPC's newer card");
    const request = card("request", 2, { relayAsk: true }, player);
    sidebar = [old, request, latest];
    popout = [];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "request", "a player's request during an NPC turn is reached in one press");
    const review = card("review", 9, { gcStep: true }, player, { actor: "agent" });
    sidebar = [old, review, latest];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "review", "a GC-only step on a player's card is the GC's first press");
    const olderReview = card("older-review", 4, { gcStep: true }, player, { actor: "agent" });
    const newerReview = card("newer-review", 10, { gcStep: true }, player, { actor: "agent" });
    const priorRound = card("prior-review", 1, { gcStep: true, rollCombat: { id: "fight", round: 0 } });
    sidebar = [priorRound, olderReview, newerReview];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "older-review", "oldest required GC step is reached in one press");
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "newer-review", "a canceled step is not revisited through fallback");
    const firstMob = card("mob-first", 4, {}, gm, { actor: "guard" });
    const secondMob = card("mob-second", 6, {}, gm, { actor: "another-guard" });
    game.combat.flags = {
      spycraft2: { mobAttack: { round: 1, members: [guard.id], cards: ["mob-first", "mob-second"] } }
    };
    sidebar = [firstMob, secondMob];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "mob-first", "mob cards are handled in attack order");
    firstMob.querySelectorAll = () => [];
    const firstDamage = card("mob-first-damage", 10, {
      checkKind: "damage",
      sourceAttack: { uuid: "ChatMessage.mob-first", hitIndex: 1 }
    });
    const secondDamage = card("mob-second-damage", 20, {
      checkKind: "damage",
      sourceAttack: { uuid: "ChatMessage.mob-second", hitIndex: 1 }
    });
    sidebar.push(firstDamage, secondDamage);
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "mob-first-damage", "the first member's damage precedes a newer member's damage");
    messages.get("mob-first-damage").flags.spycraft2.resolved = true;
    messages.get("mob-second-damage").flags.spycraft2.resolved = true;
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "mob-second", "the next member follows the finished first member");
    delete game.combat.flags;
    const defenseWait = card("defense-wait", 15, { playerFirstActor: "Actor.target" });
    const unrelatedDamage = card("unrelated-damage", 11, { checkKind: "damage" });
    const optional = card("old-optional", 12, { gcStep: true, gcOptional: true }, player, { actor: "agent" });
    sidebar = [unrelatedDamage, optional, defenseWait];
    game.users = [player];
    globalThis.fromUuidSync = () => ({ isOwner: true, testUserPermission: user => user === player });
    assert.equal(pressNextStep("button"), true);
    assert.deepEqual(
      pressed,
      [],
      "waiting for the acting attack's Defense leaves older damage and optional criticals alone"
    );
    game.users = [];
    globalThis.fromUuidSync = () => ({ isOwner: true });
    const hit1 = card("hit1", 4, { checkKind: "damage", sourceAttack: { uuid: "ChatMessage.attack", hitIndex: 1 } });
    const hit2 = card("hit2", 5, { checkKind: "damage", sourceAttack: { uuid: "ChatMessage.attack", hitIndex: 2 } });
    sidebar = [hit1, latest];
    popout = [hit2];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "hit1", "Apply comes before a newer attack, with the first burst hit first");
    assert.equal(pressActorCard(guard, "button"), true);
    assert.equal(pressed.pop(), "latest");
    sidebar = [hit1];
    popout = [hit2];
    assert.equal(pressActorCard(guard, "button"), true);
    assert.equal(pressed.pop(), "hit1", "the Console uses the same burst order across both views");
    const offturn = card("offturn", 9, {}, gm, { actor: "other" });
    sidebar = [offturn];
    popout = [];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "offturn", "the GC's off-turn card needs one press");
    game.user = player;
    noteAnnouncedCard("old");
    sidebar = [old, save1];
    popout = [save2];
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed.pop(), "save2", "an older announced card does not hide the newest pending save");
  } finally {
    noteAnnouncedCard(null);
    Object.assign(globalThis, previous);
  }
});

test("an informational Defense outcome can remain open while the next card is pressed", async () => {
  const { pressNextStep } = await import("../module/apps/keybindings.mjs");
  const previous = { document, game, ui: globalThis.ui, foundry: globalThis.foundry };
  let pressed = 0,
    focused = 0;
  class DialogV2 {
    rendered = true;
    element = { classList: { contains: cls => cls === "sc2-outcome-dialog" }, contains: () => false };
    bringToFront() {
      focused++;
    }
  }
  const dialog = new DialogV2();
  globalThis.foundry = { applications: { api: { DialogV2 }, instances: new Map([["outcome", dialog]]) } };
  globalThis.document = {
    querySelector: () => ({
      querySelectorAll: () => [
        {
          dataset: { messageId: "next" },
          querySelectorAll: selector =>
            selector.includes("targetCheckDefense")
              ? []
              : [
                  {
                    textContent: "Next",
                    click() {
                      pressed++;
                    }
                  }
                ]
        }
      ]
    })
  };
  globalThis.game = { user: { isGM: false }, actors: [], messages: new Map() };
  globalThis.ui = { notifications: { info() {} } };
  try {
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed, 1);
    dialog.element.classList.contains = () => false;
    assert.equal(pressNextStep("button"), true);
    assert.equal(pressed, 1, "an unanswered choice dialog still blocks a second action");
    assert.equal(focused, 1);
    dialog.element.contains = () => true;
    assert.equal(
      pressNextStep("button", { event: { target: {} } }),
      false,
      "Enter answering an open dialog is left to that dialog"
    );
    assert.equal(pressed, 1);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("GC shortcut presence is live and a player's damage roll is never taken by fallback", async () => {
  const { newestCardButton } = await import("../module/apps/keybindings.mjs");
  const previous = { game, fromUuidSync: globalThis.fromUuidSync };
  const player = { id: "live-owner", isGM: false, active: true };
  let message = { id: "live-card", author: player, flags: { spycraft2: {} } };
  const card = { dataset: { messageId: message.id }, querySelectorAll: () => [button] };
  const button = { dataset: { playerFirstActor: "Actor.defender" }, closest: () => card, textContent: "Resolve" };
  globalThis.game = { user: { isGM: true }, users: [player], messages: { get: () => message } };
  globalThis.fromUuidSync = () => ({ testUserPermission: user => user === player });
  const root = { querySelectorAll: () => [card] };
  try {
    assert.equal(newestCardButton(root, "button"), null);
    player.active = false;
    assert.equal(newestCardButton(root, "button"), button, "disconnected defender no longer blocks Resolve");
    player.active = true;
    assert.equal(newestCardButton(root, "button"), null, "reconnected defender answers first");
    button.dataset = { rollKey: "rollDamage" };
    assert.equal(newestCardButton(root, "button"), null, "GC never rolls a player's damage");
    message = { ...message, author: { isGM: true } };
    assert.equal(newestCardButton(root, "button"), button);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("Open my sheet works from text, number and multiline fields while roll shortcuts remain outside typing", async () => {
  const { registerKeybindings } = await import("../module/apps/keybindings.mjs");
  const previous = { document: globalThis.document, game: globalThis.game, ui: globalThis.ui };
  const listeners = new Map();
  let opened = 0,
    consumed = 0;
  const mine = {
    type: "agent",
    isOwner: true,
    sheet: {
      render: async () => {
        opened++;
      }
    }
  };
  globalThis.document = { addEventListener: (kind, run) => listeners.set(kind, run) };
  globalThis.game = {
    actors: [mine],
    user: { isGM: false, character: mine },
    keybindings: {
      register() {},
      get: (_scope, id) =>
        id === "mySheet" ? [{ key: "KeyC", modifiers: ["Alt"] }] : [{ key: "Enter", modifiers: ["Alt"] }]
    }
  };
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  try {
    registerKeybindings({});
    const press = (target, code = "KeyC") =>
      listeners.get("keydown")({
        target,
        code,
        altKey: true,
        preventDefault: () => {
          consumed++;
        },
        stopPropagation() {}
      });
    for (const target of [
      { tagName: "INPUT", type: "text" },
      { tagName: "INPUT", type: "number" },
      { tagName: "TEXTAREA" }
    ])
      press(target);
    assert.equal(opened, 3);
    assert.equal(consumed, 3);
    press({ tagName: "INPUT", type: "text" }, "Enter");
    assert.equal(consumed, 3, "a card roll is not invoked under text entry");
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("the GC boost shortcut takes the card under the pointer, else the newest card this user posted", async () => {
  const { boostCardButton } = await import("../module/apps/keybindings.mjs");
  const card = (id, buttons) => ({ dataset: { messageId: id }, querySelectorAll: () => buttons });
  const mineOld = { disabled: false, name: "mine-old" },
    theirs = { disabled: false, name: "theirs" },
    spent = { disabled: true, name: "spent" };
  const cards = [card("m1", [mineOld]), card("m2", [spent]), card("t1", [theirs])];
  const root = hovered => ({ querySelector: () => hovered ?? null, querySelectorAll: () => cards });
  const mine = id => id.startsWith("m");
  assert.equal(boostCardButton(root(), mine), mineOld, "another GC's newer card is passed over");
  assert.equal(boostCardButton(root(cards[2]), mine), theirs, "the pointer chooses any card");
  assert.equal(boostCardButton(root(cards[1]), mine), null, "a spent card under the pointer boosts nothing else");
  // A card pointed at in a popped-out chat log is outside the sidebar's list, and still the one chosen.
  const popout = card("t9", [{ disabled: false, name: "popout" }]);
  assert.equal(boostCardButton(root(), mine, undefined, root(popout)).name, "popout");
  assert.equal(
    boostCardButton(root(), () => false),
    null
  );
  const { boostRefusal } = await import("../module/apps/keybindings.mjs");
  const pointed = button => ({
    querySelector: selector => (selector.includes("message-id") ? { querySelector: () => button } : null)
  });
  assert.match(boostRefusal(pointed(null)), /has no GC boost/);
  assert.match(
    boostRefusal(pointed({ dataset: { tooltip: "Already boosted." } })),
    /cannot be boosted: Already boosted\./
  );
  assert.match(boostRefusal({ querySelector: () => null }), /None of your cards/);
});

test("a mouse click lets go of a button so shortcuts keep working; a keyboard press keeps its focus", async () => {
  const { releaseFocusAfterClick } = await import("../module/apps/keybindings.mjs");
  let blurred = 0;
  const button = (inside, dialog = false) => {
    const self = {
      blur: () => blurred++,
      closest: selector =>
        selector.startsWith("button") ? self : selector.startsWith("dialog") ? (dialog ? {} : null) : inside ? {} : null
    };
    return self;
  };
  const sheetButton = button(true);
  assert.equal(releaseFocusAfterClick({ detail: 1, target: sheetButton }, sheetButton), true);
  assert.equal(blurred, 1);
  assert.equal(releaseFocusAfterClick({ detail: 0, target: sheetButton }, sheetButton), false, "keyboard press");
  const elsewhere = button(false);
  assert.equal(releaseFocusAfterClick({ detail: 1, target: elsewhere }, elsewhere), false, "not this system's");
  const inDialog = button(true, true);
  assert.equal(releaseFocusAfterClick({ detail: 1, target: inDialog }, inDialog), false, "dialogs keep focus");
  assert.equal(releaseFocusAfterClick({ detail: 1, target: sheetButton }, {}), false, "focus already moved");
  assert.equal(blurred, 1);
});

test("the focus release leaves Foundry's own sidebar buttons alone", async () => {
  const { releaseFocusAfterClick } = await import("../module/apps/keybindings.mjs");
  const tab = {
    blur() {},
    closest: selector => (selector.startsWith("button") ? tab : selector.includes("#sidebar") ? {} : null)
  };
  assert.equal(releaseFocusAfterClick({ detail: 1, target: tab }, tab), false);
});

test("a damage card shows what applying it did, as text, one line per outcome", async () => {
  const { renderDamageResults } = await import("../module/apps/chat-controls.mjs");
  const html = new Element("li");
  html.querySelector(".message-content").prepend = function (...nodes) {
    this.children.unshift(...nodes);
  };
  renderDamageResults(
    {
      checkKind: "damage",
      damageAppliedBy: {
        a: { targetUuid: "Actor.k", name: "Kevin", damage: 9, kind: "lethal", report: ["Kevin takes 9 damage."] },
        b: {
          targetUuid: "Actor.g",
          name: "Guard",
          damage: 4,
          kind: "lethal",
          report: ["<img src=x onerror=alert(1)>"]
        },
        c: { targetUuid: "Actor.n", name: "Old", damage: 2, kind: "lethal" }
      }
    },
    html
  );
  const section = html.content.children[0];
  assert.equal(section.className, "spycraft2 sc2-damage-results");
  assert.deepEqual(
    section.children.map(p => [p.tag, p.textContent, p.innerHTML]),
    [
      ["p", "Kevin takes 9 damage.", undefined],
      ["p", "<img src=x onerror=alert(1)>", undefined]
    ]
  );
  const none = new Element("li");
  renderDamageResults({ checkKind: "attack", damageAppliedBy: { a: { report: ["x"] } } }, none);
  assert.equal(none.content, undefined);
});

test("a damage report kept on the card is plain text within its limits", async () => {
  const { reportText, validReport } = await import("../module/rules/damage-application.mjs");
  assert.deepEqual(reportText(["<b>Kevin</b> &amp; Co take 9 damage.", "", 3, "  two   spaces "]), [
    "Kevin & Co take 9 damage.",
    "two spaces"
  ]);
  assert.equal(reportText(Array(20).fill("x")).length, 12);
  assert.equal(validReport(undefined), true);
  assert.equal(validReport(["ok"]), true);
  assert.equal(validReport([{}]), false);
  assert.equal(validReport(["x".repeat(401)]), false);
});

test("End my turn finds the fight where the acting combatant is the player's own, and the GC's active fight", async () => {
  const { myTurnCombat } = await import("../module/apps/keybindings.mjs");
  const fight = (owned, started = true) => ({ started, combatant: { isOwner: owned } });
  const theirs = fight(false),
    mine = fight(true),
    notBegun = fight(true, false);
  const player = { isGM: false },
    gc = { isGM: true };
  assert.equal(myTurnCombat({ user: player, combats: [theirs, mine], active: theirs }), mine);
  assert.equal(myTurnCombat({ user: player, combats: [theirs, notBegun], active: theirs }), null);
  assert.equal(myTurnCombat({ user: player, combats: [], active: null }), null);
  assert.equal(myTurnCombat({ user: gc, combats: [mine], active: theirs }), theirs);
  assert.equal(myTurnCombat({ user: gc, combats: [mine], active: notBegun }), null);
});

test("Open my character sheet takes the assigned character, else the only agent the player owns", async () => {
  const { myCharacter } = await import("../module/apps/keybindings.mjs");
  const agent = (name, isOwner = true) => ({ name, type: "agent", isOwner });
  const vector = agent("Vector");
  assert.equal(myCharacter({ character: vector }, []), vector);
  assert.equal(myCharacter({ isGM: false }, [vector, agent("Other", false), { type: "npc", isOwner: true }]), vector);
  assert.equal(myCharacter({ isGM: false }, [vector, agent("Second")]), null, "two agents: no guess");
  assert.equal(myCharacter({ isGM: true }, [vector]), null, "a GC owns every agent");
});

test("damage frozen for a cover save offers no stale boost, reroll or confirmation", () => {
  actor = makeActor();
  const shown = labels(message({ checkKind: "damage", coverDamageFrozen: "cover-review", effectiveTotal: 12 }));
  assert.ok(!shown.some(label => /Spend action dice|Generous|Confirm result|Re-roll/.test(label)), shown.join("; "));
});

test("a miss settled against a hidden Defense ends the player's boosting, with the reason shown", () => {
  actor = makeActor({ system: { classLevels: {}, activeFeatNames: [], actionDice: { value: 2, die: 4 } } });
  const resolution = { hit: false, defenseHidden: true, targetUuid: "Actor.npc", defense: 18 };
  const msg = message({ checkKind: "attack", attackResolution: resolution });
  const controls = rollPipeline.chatControls({
    message: msg,
    check: msg.flags.spycraft2,
    actor,
    user: game.user,
    checkKind: "attack"
  });
  const spend = controls.filter(c => c.label.includes("action di") || c.label.includes("Generous"));
  assert.equal(spend.length, 1);
  assert.match(spend[0].disabled, /hidden Defense/);
  // The GC can still boost and correct the card; a visible Defense keeps the player's boost too.
  const gc = labels(msg, { isGM: true });
  assert.ok(gc.some(label => label.includes("Spend 1 action die")));
  const seen = message({ checkKind: "attack", attackResolution: { ...resolution, defenseHidden: false } });
  const open = rollPipeline.chatControls({
    message: seen,
    check: seen.flags.spycraft2,
    actor,
    user: game.user,
    checkKind: "attack"
  });
  assert.ok(open.some(c => c.label.includes("Spend 1 action die") && !c.disabled));
});

test("canceling a request does not reopen an optional shortcut step", async () => {
  const { shortcutProgress } = await import("../module/apps/keybindings.mjs");
  for (const key of ["criticalRequest", "coverRequest"])
    for (const state of ["cancelled", "failed", "complete"])
      assert.equal(shortcutProgress({ flags: { spycraft2: { [key]: { state } } } }), false);
  assert.equal(shortcutProgress({ flags: { spycraft2: { criticalRequest: { state: "waiting" } } } }), true);
  assert.equal(shortcutProgress({ flags: { spycraft2: { coverInterception: { state: "reviewed" } } } }), true);
});

test("the player's next-step key explains that a checked Defense waits on the attacker", async () => {
  const { pressNextStep, noteDefenseChecked } = await import("../module/apps/keybindings.mjs");
  const previous = { document, game, ui: globalThis.ui },
    notices = [];
  globalThis.document = { querySelector: () => ({ querySelectorAll: () => [] }) };
  globalThis.game = {
    user: { id: "player", isGM: false },
    actors: [],
    messages: new Map([["checked-defense", { rolls: [], flags: { spycraft2: { checkKind: "attack" } } }]])
  };
  globalThis.ui = { notifications: { info: text => notices.push(text) } };
  try {
    noteDefenseChecked("checked-defense");
    assert.equal(pressNextStep("button"), true);
    assert.match(notices.at(-1), /Defense is checked/);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("a roll stays open until the GC narrates it: the roller marks it done, the GC narrates and can reopen it", async () => {
  const { happyMark } = await import("../module/rules/narration.mjs");
  actor = makeActor();
  const gc = { isGM: true },
    done = patch => message({ ...patch, happy: happyMark(message(patch).flags.spycraft2) });
  // The roller: a done mark that can be taken back, never a close.
  assert.equal(labels(message({})).at(-1), "card:I'm done");
  assert.equal(labels(done({})).at(-1), "card:Not done yet");
  // A boost or reroll after the mark takes it away by itself.
  const changed = done({});
  changed.flags.spycraft2.effectiveTotal = 19;
  assert.equal(labels(changed).at(-1), "card:I'm done");
  // What the GC decides from the result does not: on a secret roll the mark must not show that anything happened.
  for (const decision of [
    { successConfirmed: true },
    { criticalFailure: true },
    { attackResolution: { hit: true } },
    { errorActivationDeclined: true },
    { criticalActivation: { jinx: { id: "x" } } }
  ]) {
    const decided = done({});
    Object.assign(decided.flags.spycraft2, decision);
    assert.equal(labels(decided).at(-1), "card:Not done yet", JSON.stringify(decision));
  }
  // The GC narrates; once the roller is done, narrating leads the row.
  assert.equal(labels(message({}), gc).at(-1), "card:Narrate and finish");
  const ready = done({});
  const { cardStepControls } = await import("../module/apps/chat-controls.mjs");
  const step = msg =>
    cardStepControls(
      rollPipeline.chatControls({ message: msg, check: msg.flags.spycraft2, actor, user: gc }),
      msg.flags.spycraft2
    );
  const narrate = step(ready).find(c => c.id === "finishControl");
  assert.equal(narrate.label, "Narrate and finish");
  assert.equal(narrate.emphasis, "primary");
  // One primary step per row: while another step leads (rolling a hit's damage), Narrate waits its turn.
  const row = cardStepControls([
    { id: "attackResolutionControl", label: "Roll damage", emphasis: "primary" },
    { ...narrate, emphasis: "quiet", leadsWhenFree: true }
  ]);
  assert.deepEqual(
    row.map(c => c.emphasis),
    ["primary", "quiet"]
  );
  // A narrated roll: the GC can open it again, the roller cannot.
  const { postedKeys } = await import("../module/rules/narration.mjs");
  const narrated = { resolved: true, narrated: true, postedKeys: postedKeys(message({}).flags.spycraft2) };
  assert.deepEqual(labels(message(narrated), gc), ["card:Reopen"]);
  // Dice spent on it before it was narrated leave it reopenable.
  const boosted = {
    ...narrated,
    boostTotal: 5,
    boostSpent: 1,
    effectiveTotal: 19,
    lastBoostPayment: { id: "p" },
    lastBoostDice: [5],
    gcBoosts: [3],
    happy: "x"
  };
  assert.deepEqual(labels(message(boosted), gc), ["card:Reopen"]);
  // The roller can only ask for it; once asked, the GC answers with Reopen (now the row's lead) or leaves it closed.
  assert.deepEqual(labels(message(narrated)), ["card:Ask GC to reopen"]);
  assert.deepEqual(labels(message(narrated, { blind: true })), []);
  assert.deepEqual(labels(message(narrated, { isAuthor: false })), []);
  const asked = { ...narrated, reopenRequest: { userId: "player", at: 1 } };
  assert.deepEqual(labels(message(asked)), ["card:Reopen asked"]);
  assert.deepEqual(labels(message(asked), gc), ["card:Reopen", "card:Leave closed"]);
  assert.equal(step(message(asked))[0].emphasis, "primary");
  // A request to reopen brings the narrated card back into the GC's Open rolls list.
  const { openRolls: listed, reopenAsked } = await import("../module/rules/narration.mjs");
  const askedCheck = message(asked).flags.spycraft2;
  assert.equal(reopenAsked(askedCheck), true);
  assert.equal(reopenAsked({ ...askedCheck, successConfirmed: true }), false);
  assert.deepEqual(
    listed([message(narrated, { id: "n" }), message(asked, { id: "a" })], { actorOf: () => actor }).map(row => [
      row.id,
      row.reopen,
      row.ready
    ]),
    [["a", true, false]]
  );
  // Only a card closed with Narrate, and only while nothing was settled from its result.
  assert.deepEqual(labels(message({ resolved: true }), gc), []);
  for (const settled of [
    { superseded: true },
    { attackResolution: { hit: true } },
    { opposed: { outcome: "won", total: 12 } },
    { successConfirmed: true },
    { criticalSuccess: true },
    { betterLuckRefunded: true },
    { checkKind: "attack", damageApplicationStarted: true },
    { feintSettlement: { id: "f" } },
    { tripSettlement: { id: "t" } },
    // Whatever a rule calls what it wrote after the roll was posted, it counts as settled from it.
    { unnerving: { grade: 1 } },
    { strutPoolId: "strut" },
    { directedSettlement: { id: "d" } },
    { cheapShotRecovery: true },
    // A card posted before its fields were recorded is never reopened.
    { postedKeys: undefined }
  ])
    assert.deepEqual(labels(message({ ...narrated, ...settled }), gc), [], JSON.stringify(settled));
  // Another card that names this one (the other side of an opposed comparison, say) has used its result.
  const { usedElsewhere } = await import("../module/rules/narration.mjs");
  const others = new Map([
    ["other", { id: "other", flags: { spycraft2: { opposed: { messageUuid: "ChatMessage.msg", outcome: "won" } } } }]
  ]);
  assert.equal(usedElsewhere({ id: "msg", uuid: "ChatMessage.msg" }, others), true);
  assert.equal(usedElsewhere({ id: "lone", uuid: "ChatMessage.lone" }, others), false);
  // The card a reroll replaced names its replacement; that is no use of the replacement's result.
  const replaced = new Map([
    [
      "old",
      { id: "old", flags: { spycraft2: { superseded: "ChatMessage.new", bonusTransferredTo: "ChatMessage.new" } } }
    ]
  ]);
  assert.equal(usedElsewhere({ id: "new", uuid: "ChatMessage.new" }, replaced), false);
  // A result no die can change keeps the roller's Finish, and is not reopened.
  assert.equal(labels(message({ actionDiceAllowed: false, checkMethod: "take10" })).at(-1), "card:Finish");
  assert.deepEqual(labels(message({ ...narrated, checkMethod: "take10" }), gc), []);
});

test("a boost waiting on the error decision is shown to its roller and the GC, and the GC can let it through", () => {
  actor = makeActor();
  const prior = game.user;
  const requests = { r: { input: { count: 2 }, userId: "player", at: 1 } };
  try {
    game.user = { id: "player", isGM: false };
    const html = new Element("li");
    renderCheckControls(message({ naturalDie: 1, error: 1, secretBoostRequests: requests }), html);
    assert.ok(html.content.children.some(n => /Your spend of 2 action dice waits for the GC/.test(n.textContent)));
    // ...and can take it back.
    const takeBack = rollPipeline
      .chatControls({
        message: message({ naturalDie: 1, error: 1, secretBoostRequests: requests }),
        check: { ...message({ naturalDie: 1, error: 1, secretBoostRequests: requests }).flags.spycraft2 },
        actor,
        user: game.user
      })
      .find(c => c.id === "withdrawBoostControl");
    assert.equal(takeBack.label, "Take back waiting spend");
    // Not on a secret card: how long a spend waits there would show the hidden result.
    const secretRow = new Element("li");
    renderCheckControls(message({ secretBoostRequests: requests }, { blind: true }), secretRow);
    assert.deepEqual(
      secretRow.children[0].children.map(b => b.textContent),
      ["Spend action dice…", "I'm done"]
    );
    // Someone else's waiting spend is not theirs to see.
    game.user = { id: "other", isGM: false };
    const other = new Element("li");
    renderCheckControls(
      message({ naturalDie: 1, error: 1, secretBoostRequests: requests }, { isAuthor: false }),
      other
    );
    assert.ok(!(other.content?.children ?? []).some(n => /waits/.test(n.textContent)));
    const notMine = message({ naturalDie: 1, error: 1, secretBoostRequests: requests }, { isAuthor: false });
    assert.ok(
      !rollPipeline
        .chatControls({ message: notMine, check: notMine.flags.spycraft2, actor, user: game.user })
        .some(c => c.id === "withdrawBoostControl")
    );
    // The GC sees the request and can decline the error on an ordinary card as well as a secret one.
    game.user = { id: "gc", isGM: true };
    const gcView = new Element("li");
    const card = message({ naturalDie: 1, error: 1, secretBoostRequests: requests });
    renderCheckControls(card, gcView);
    assert.ok(gcView.content.children.some(n => /asked to spend 2 action dice on this roll/.test(n.textContent)));
    assert.ok(
      rollPipeline
        .chatControls({ message: card, check: card.flags.spycraft2, actor, user: game.user })
        .some(c => c.id === "secretErrorDeclineControl")
    );
  } finally {
    game.user = prior;
  }
});

test("a secret roll's roller can spend action dice on it and mark it done, and sees nothing else", async () => {
  actor = makeActor();
  const html = new Element("li"),
    msg = message({}, { blind: true });
  renderCheckControls(msg, html);
  // The note says where the result went; the row holds only the spend dialog and the done mark.
  assert.match(html.content.children[0].textContent, /Secret check/);
  assert.deepEqual(
    html.children[0].children.map(b => b.textContent),
    ["Spend action dice…", "I'm done"]
  );
  // The spend is offered whatever the hidden result: an open error decision is met on the GC's side, not shown here.
  const waiting = new Element("li");
  renderCheckControls(message({ naturalDie: 1, error: 1 }, { blind: true }), waiting);
  const [spend] = waiting.children[0].children;
  assert.equal(spend.textContent, "Spend action dice…");
  assert.notEqual(spend.disabled, true);
  // A secret attack shows the same row before and after the GC records a hit, a miss or a critical failure.
  const rowFor = patch => {
    const li = new Element("li");
    renderCheckControls(message({ checkKind: "attack", ...patch }, { blind: true }), li);
    return li.children[0]?.children.map(b => b.textContent);
  };
  const before = rowFor({});
  assert.deepEqual(before, ["Spend action dice…", "I'm done"]);
  for (const patch of [
    { attackResolution: { hit: true, hits: 1 } },
    { attackResolution: { hit: false } },
    { criticalFailure: true, successConfirmed: false },
    { npcDefensePending: true }
  ])
    assert.deepEqual(rowFor(patch), before, JSON.stringify(patch));
  // The GC can let a waiting spend through by declining the error, with no other payment.
  {
    const gc = { isGM: true },
      erred = message(
        { naturalDie: 1, error: 1, secretBoostRequests: { r: { input: { count: 1 }, at: 1 } } },
        { blind: true }
      );
    const updates = [];
    erred.update = async data => updates.push(data);
    const ids = msg =>
      rollPipeline.chatControls({ message: msg, check: msg.flags.spycraft2, actor, user: gc }).map(c => c.id);
    const decline = rollPipeline
      .chatControls({ message: erred, check: erred.flags.spycraft2, actor, user: gc })
      .find(c => c.id === "secretErrorDeclineControl");
    assert.equal(decline.label, "Decline the error");
    await decline.run();
    assert.deepEqual(updates, [{ "flags.spycraft2.errorActivationDeclined": true }]);
    // Not without a waiting spend, not once declined, and never for the player.
    assert.ok(!ids(message({ naturalDie: 1, error: 1 }, { blind: true })).includes("secretErrorDeclineControl"));
    erred.flags.spycraft2.errorActivationDeclined = true;
    assert.ok(!ids(erred).includes("secretErrorDeclineControl"));
    delete erred.flags.spycraft2.errorActivationDeclined;
    assert.ok(
      !rollPipeline
        .chatControls({ message: erred, check: erred.flags.spycraft2, actor, user: { isGM: false } })
        .some(c => c.id === "secretErrorDeclineControl")
    );
  }
  // A secret roll no die can change is closed by the GC.
  const fixed = new Element("li");
  renderCheckControls(message({ actionDiceAllowed: false, checkMethod: "take10" }, { blind: true }), fixed);
  assert.equal(fixed.children.length, 0);
  // Someone else's secret roll shows nothing at all.
  const other = new Element("li");
  renderCheckControls(message({}, { blind: true, isAuthor: false }), other);
  assert.equal(other.children.length, 0);
  assert.equal(other.content, undefined);
  // Nor does a whispered roll that is not blind, for a player outside the whisper who owns the character.
  const whispered = () => message({}, { isAuthor: false, whisper: ["gc"], isContentVisible: false });
  const outside = new Element("li");
  renderCheckControls(whispered(), outside);
  assert.equal(outside.children.length, 0);
  assert.equal(outside.content, undefined);
  // The GC follows Foundry's answer too: steps on a whispered card sent to the GC, none on one that is not.
  const player = game.user;
  game.user = { id: "gc", isGM: true };
  try {
    const sent = new Element("li");
    renderCheckControls(message({}, { isAuthor: false, whisper: ["gc"], isContentVisible: true }), sent);
    assert.ok(sent.children.length > 0);
    const notSent = new Element("li");
    renderCheckControls(message({}, { isAuthor: false, whisper: ["p1"], isContentVisible: false }), notSent);
    assert.equal(notSent.children.length, 0);
  } finally {
    game.user = player;
  }
});

// Foundry's update merges an object written over an object; these cards do the same, so a state that relied on
// being replaced would show here.
const merging = card => async patch => {
  for (const [path, value] of Object.entries(patch)) {
    const key = path.split(".").at(-1).replace(/^-=/, "");
    const record = card.flags.spycraft2;
    if (path.includes("-=") || value?.constructor?.name === "ForcedDeletion") delete record[key];
    else if (value && typeof value === "object" && record[key] && typeof record[key] === "object")
      Object.assign(record[key], value);
    else record[key] = value;
  }
};

test("a spend-up-to order waits on the card until the GC applies it against the DC, one die at a time", async () => {
  const { spendOrderStep, lastSpendOrder, spendOrderContent } = await import("../module/rules/action-dice.mjs");
  const { applySpendOrder, withdrawSpendOrder, spendOrderTiming } = await import("../module/apps/spend-order.mjs");
  spendOrderTiming.settle = 0;
  const { narrateReady, happyMark } = await import("../module/rules/narration.mjs");
  // The step: spend while the DC is out of the total's reach but within what the dice left could add.
  assert.deepEqual(spendOrderStep({ total: 15, dc: 15, spent: 0, limit: 2, die: 4 }), {
    step: "stop",
    reason: "reached"
  });
  assert.deepEqual(spendOrderStep({ total: 12, dc: 15, spent: 0, limit: 2, die: 4 }), { step: "spend" });
  assert.deepEqual(spendOrderStep({ total: 12, dc: 15, spent: 2, limit: 2, die: 4 }), { step: "stop", reason: "used" });
  assert.deepEqual(spendOrderStep({ total: 5, dc: 15, spent: 0, limit: 1, die: 4 }), {
    step: "stop",
    reason: "out of reach"
  });
  // Dice spent elsewhere meanwhile count: one d4 left cannot close a gap of 15, so nothing is spent.
  assert.deepEqual(spendOrderStep({ total: 0, dc: 15, spent: 0, limit: 3, die: 4, available: 1 }), {
    step: "stop",
    reason: "out of reach"
  });
  assert.deepEqual(spendOrderStep({ total: 10, dc: 15, spent: 0, limit: 3, die: 4, available: 0 }), {
    step: "stop",
    reason: "used"
  });
  // Each character starts from the last order it gave; a roll made without the field leaves that habit alone.
  const posted = [
    { flags: { spycraft2: { actorUuid: "Actor.a", checkKind: "skill", spendUpTo: 2 } } },
    { flags: { spycraft2: { actorUuid: "Actor.b", checkKind: "skill", spendUpTo: 3 } } },
    { flags: { spycraft2: { actorUuid: "Actor.a", checkKind: "skill", spendUpTo: null } } }
  ];
  assert.equal(lastSpendOrder({ uuid: "Actor.a" }, posted), 2);
  assert.equal(lastSpendOrder({ uuid: "Actor.c" }, posted), 0);
  // The skill dialog offers the field to an agent with dice, starting from that habit and capped at the dice held.
  const [piece] = spendOrderContent(
    { actor: { type: "agent", uuid: "Actor.a", system: { actionDice: { value: 3 } } } },
    posted
  );
  assert.match(piece.html, /name="spendUpTo" min="0" max="3" step="1" value="2"/);
  assert.deepEqual(spendOrderContent({ actor: { type: "npc", system: { actionDice: { value: 3 } } } }, posted), []);
  assert.deepEqual(
    rollPipeline.read({ dialog: "skill", actor: { system: { actionDice: { value: 3 } } } }, { spendUpTo: "9" })
      .spendUpTo,
    3
  );
  // A number already within the cap is kept, whether it arrives among the options or from the dialog's own fields.
  const holder = { system: { actionDice: { value: 3 } } };
  assert.equal(rollPipeline.read({ dialog: "skill", actor: holder }, { spendUpTo: 2 }).spendUpTo, 2);
  assert.equal(rollPipeline.read({ dialog: "skill", actor: holder, entered: { spendUpTo: 2 } }, {}).spendUpTo, 2);
  // The order is recorded on the card; a reroll starts without one, whatever the first card carried.
  assert.equal(rollPipeline.flags({ checkKind: "skill", options: { spendUpTo: 2 } }).spendUpTo, 2);
  assert.equal(rollPipeline.flags({ checkKind: "skill", options: { spendUpTo: 2, rerollOf: "m" } }).spendUpTo, null);
  const untouched = { check: "x" };
  assert.equal(rollPipeline.read({ dialog: "skill", actor: { system: {} } }, untouched), untouched);

  const prior = { user: game.user, ui: globalThis.ui };
  const notes = [];
  globalThis.ui = { notifications: { info: text => notes.push(text), warn: text => notes.push(text) } };
  try {
    const card = message({ effectiveTotal: 10, spendUpTo: 3 });
    card.update = merging(card);
    const rolled = [3, 4, 4];
    actor = makeActor({
      system: { classLevels: {}, activeFeatNames: [], resourceUses: {}, actionDice: { value: 3, die: 4 } },
      async boostCheck(msg, options) {
        this.calls.push(["boostCheck", options]);
        msg.flags.spycraft2.effectiveTotal += rolled.shift();
        return { ok: true };
      }
    });
    // The roller sees their order and can take it back; the GC is offered to apply it.
    game.user = { id: "player", isGM: false };
    assert.ok(labels(card).includes("card:Take back spend order"));
    game.user = { id: "gc", isGM: true };
    assert.ok(labels(card).includes("card:Apply spend order (up to 3 dice)…"));
    // A Take 10 or otherwise unboostable roll carries no order: nothing is offered and nothing holds the card.
    const { spendOrderLimit, spendOrderOpen: openNow } = await import("../module/rules/action-dice.mjs");
    assert.equal(spendOrderLimit({ spendUpTo: 2, checkMethod: "take10" }), 0);
    assert.equal(spendOrderLimit({ spendUpTo: 2, actionDiceAllowed: false }), 0);
    assert.equal(openNow({ spendUpTo: 2, checkMethod: "take20" }), false);
    assert.equal(spendOrderLimit({ spendUpTo: 2 }), 2);
    // Marked done, the card still waits for the order.
    card.flags.spycraft2.happy = happyMark(card.flags.spycraft2);
    assert.equal(narrateReady({ ...card.flags.spycraft2, checkMethod: "roll" }, actor), false);
    // Against DC 16: 10 + 3 = 13, + 4 = 17, and it stops there with a die left.
    const result = await applySpendOrder(card, actor, { dc: 16, boostInput: () => ({ calculating: true }) });
    assert.deepEqual(result, { spent: 2, reason: "reached" });
    // The claim's keys are still on the record after the merge; the order is settled all the same, for good.
    const {
      spendOrderOpen: stillOpen,
      spendOrderApplying,
      SPEND_ORDER_CLAIM_MS: lapse
    } = await import("../module/rules/action-dice.mjs");
    assert.ok(card.flags.spycraft2.spendOrderState.token);
    assert.equal(spendOrderApplying(card.flags.spycraft2), false);
    assert.equal(stillOpen(card.flags.spycraft2, Date.now() + lapse + 1), false);
    const boosts = actor.calls.filter(([name]) => name === "boostCheck");
    assert.equal(boosts.length, 2);
    assert.deepEqual(boosts[0][1], { calculating: true, count: 1 }, "the character's usual boost choices are kept");
    assert.equal(card.flags.spycraft2.spendOrderState.spent, 2);
    assert.ok(!labels(card).some(label => /spend order/i.test(label)), "applied once");
    // Taken back while the GC was entering the DC: nothing is spent, and the take-back stands.
    const late = message({ effectiveTotal: 10, spendUpTo: 2, spendOrderState: { phase: "cancelled" } });
    const before = actor.calls.length;
    assert.equal(await applySpendOrder(late, actor, { dc: 30 }), false);
    assert.equal(actor.calls.length, before);
    assert.equal(late.flags.spycraft2.spendOrderState.phase, "cancelled");
    // Taken back between dice: the die already rolled stands, no more are spent, and the take-back is kept.
    const midway = message({ effectiveTotal: 5, spendUpTo: 3 });
    midway.update = merging(midway);
    const roller = makeActor({
      system: { classLevels: {}, activeFeatNames: [], resourceUses: {}, actionDice: { value: 3, die: 4 } },
      async boostCheck(msg) {
        msg.flags.spycraft2.effectiveTotal += 2;
        Object.assign(msg.flags.spycraft2.spendOrderState, { phase: "cancelled" });
        return { ok: true };
      }
    });
    assert.deepEqual(await applySpendOrder(midway, roller, { dc: 12 }), { spent: 1, reason: "withdrawn" });
    assert.equal(midway.flags.spycraft2.spendOrderState.phase, "cancelled");
    // Shaken II adds one die to the check's boosts, once: an order for 3 buys two boosts, the first paid with 2 dice.
    const shaken = message({ effectiveTotal: 5, spendUpTo: 3 });
    shaken.update = merging(shaken);
    let shakenBoosts = 0;
    const strained = makeActor({
      system: {
        classLevels: {},
        activeFeatNames: [],
        resourceUses: {},
        actionDice: { value: 5, die: 6 },
        shakenState: { sourceKind: "effects", grade: 2 }
      },
      async boostCheck(msg) {
        shakenBoosts++;
        msg.flags.spycraft2.effectiveTotal += 1;
        return { ok: true };
      }
    });
    assert.deepEqual(await applySpendOrder(shaken, strained, { dc: 14 }), { spent: 3, reason: "used" });
    assert.equal(shakenBoosts, 2);
    // A run cut short after one paid die left its progress on the card: once the claim lapses, only the rest is spent.
    const cut = message({ effectiveTotal: 5, spendUpTo: 2 });
    cut.update = merging(cut);
    cut.flags.spycraft2.spendOrderState = { phase: "applying", token: "gone", dc: 20, spent: 1, at: 0 };
    let cutBoosts = 0;
    const plain = makeActor({
      system: { classLevels: {}, activeFeatNames: [], resourceUses: {}, actionDice: { value: 5, die: 4 } },
      async boostCheck(msg) {
        cutBoosts++;
        msg.flags.spycraft2.effectiveTotal += 1;
        return { ok: true };
      }
    });
    assert.deepEqual(await applySpendOrder(cut, plain, { dc: 12 }), { spent: 1, reason: "used" });
    assert.equal(cutBoosts, 1);
    assert.equal(cut.flags.spycraft2.spendOrderState.spent, 2);
    // While a claim is live, a card marked done is still not ready for bulk narration.
    const settled = { ...card.flags.spycraft2, checkMethod: "roll" };
    settled.happy = happyMark(settled);
    assert.equal(narrateReady(settled, actor), true);
    const claimed = { phase: "applying", token: "t", at: Date.now() };
    assert.equal(narrateReady({ ...settled, spendOrderState: claimed }, actor), false);
    // Another GC's claim landing just after ours wins: this client spends nothing and leaves that claim alone.
    const rivalCard = message({ effectiveTotal: 5, spendUpTo: 2 });
    rivalCard.update = merging(rivalCard);
    spendOrderTiming.settle = 5;
    const losing = applySpendOrder(rivalCard, plain, { dc: 12 });
    await new Promise(resolve => setTimeout(resolve, 0));
    rivalCard.flags.spycraft2.spendOrderState.token = "rival";
    assert.equal(await losing, false);
    spendOrderTiming.settle = 0;
    assert.equal(cutBoosts, 1);
    assert.equal(rivalCard.flags.spycraft2.spendOrderState.token, "rival");
    // A first boost that is refused, or throws, leaves the order waiting for another try, with no claim left behind.
    const refusedCard = message({ effectiveTotal: 5, spendUpTo: 2 });
    refusedCard.update = merging(refusedCard);
    const refusing = makeActor({
      system: { classLevels: {}, activeFeatNames: [], resourceUses: {}, actionDice: { value: 3, die: 4 } },
      async boostCheck() {
        throw new Error("write refused");
      }
    });
    const quiet = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await applySpendOrder(refusedCard, refusing, { dc: 9 }), { spent: 0, reason: "refused" });
    } finally {
      console.error = quiet;
    }
    assert.equal(refusedCard.flags.spycraft2.spendOrderState, undefined);
    // A second press while the first is still spending finds the order claimed.
    let release;
    const slowCard = message({ id: "slow", effectiveTotal: 5, spendUpTo: 2 });
    slowCard.update = merging(slowCard);
    const slow = makeActor({
      system: { classLevels: {}, activeFeatNames: [], resourceUses: {}, actionDice: { value: 3, die: 4 } },
      boostCheck: msg =>
        new Promise(resolve => {
          release = () => {
            msg.flags.spycraft2.effectiveTotal = 20;
            resolve({ ok: true });
          };
        })
    });
    const first = applySpendOrder(slowCard, slow, { dc: 8 });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(await applySpendOrder(slowCard, slow, { dc: 8 }), false);
    // The roller can still take it back while it is applied: the die already rolling stands, no more are spent.
    game.user = { id: "player", isGM: false };
    assert.ok(labels(slowCard).includes("card:Take back spend order"));
    game.user = { id: "gc", isGM: true };
    assert.ok(!labels(slowCard).some(label => /Apply spend order/.test(label)));
    // A claim left behind by a client that closed lapses, so the order is never stuck.
    const { spendOrderOpen, SPEND_ORDER_CLAIM_MS } = await import("../module/rules/action-dice.mjs");
    assert.equal(spendOrderOpen(slowCard.flags.spycraft2), false);
    assert.equal(spendOrderOpen(slowCard.flags.spycraft2, Date.now() + SPEND_ORDER_CLAIM_MS + 1), true);
    release();
    assert.deepEqual(await first, { spent: 1, reason: "reached" });
    // A player cannot apply one, and takes back only an order still waiting.
    game.user = { id: "player", isGM: false };
    const other = message({ effectiveTotal: 10, spendUpTo: 2 });
    other.update = merging(other);
    assert.equal(await applySpendOrder(other, actor, { dc: 12 }), false);
    assert.equal(await withdrawSpendOrder(other), true);
    assert.equal(other.flags.spycraft2.spendOrderState.phase, "cancelled");
    assert.equal(await withdrawSpendOrder(other), false);
  } finally {
    game.user = prior.user;
    globalThis.ui = prior.ui;
  }
});

test("the roller can request a paid threat activation from an empty ordinary balance", async () => {
  const { playerCriticalControls } = await import("../module/apps/gc/npc-card-dice.mjs");
  const prior = game.users;
  try {
    game.users = { activeGM: { id: "gc" } };
    actor = makeActor({ system: { actionDice: { value: 0, die: 6 } } });
    const msg = message({ rawTotal: 25, naturalDie: 20, threatConfirmed: true });
    const ctx = { actor, check: msg.flags.spycraft2, message: msg, user: { isGM: false } };
    assert.equal(playerCriticalControls(ctx)[0].disabled, undefined);
    // A request's time is on the server's clock (#659).
    game.time = { serverTime: 5000 };
    ctx.check.criticalRequest = { state: "waiting", expiresAt: 5000 + 5000 };
    assert.match(playerCriticalControls(ctx)[0].disabled, /reviewing/);
  } finally {
    game.users = prior;
    delete game.time;
  }
});

test("Shift-click on agent attack threat activates standard critical preset in one click (#911)", async t => {
  const priorFromUuid = globalThis.fromUuidSync;
  const priorUser = game.user;
  t.after(() => {
    globalThis.fromUuidSync = priorFromUuid;
    game.user = priorUser;
  });
  game.user = { isGM: true };

  const targets = {
    "Actor.specialAlive": { type: "agent", uuid: "Actor.specialAlive", system: { vitality: { value: 12 } } },
    "Actor.specialZero": { type: "agent", uuid: "Actor.specialZero", system: { vitality: { value: 0 } } },
    "Actor.standardNpc": { type: "npc", uuid: "Actor.standardNpc", system: { npcType: "standard" } }
  };
  globalThis.fromUuidSync = uuid => targets[uuid] ?? actor;

  const getCriticalControl = (msg, currentActor = actor) =>
    rollPipeline
      .chatControls({
        message: msg,
        check: msg.flags.spycraft2,
        actor: currentActor,
        user: { isGM: true },
        checkKind: msg.flags.spycraft2.checkKind
      })
      .find(c => c.id === "criticalControl");

  const cases = [
    {
      name: "Special target with vitality > 0",
      targetUuid: "Actor.specialAlive",
      preset: "hit.wounds",
      hintMatch: /Shift-click.*wounds.*1 action die/i
    },
    {
      name: "Special target at 0 vitality",
      targetUuid: "Actor.specialZero",
      preset: "hit.ouchAtZero",
      hintMatch: /Shift-click.*Table of Ouch.*1 action die/i
    },
    {
      name: "Standard target",
      targetUuid: "Actor.standardNpc",
      preset: "hit.saves1",
      hintMatch: /Shift-click.*1 failed Damage save.*1 action die/i
    }
  ];

  for (const tc of cases) {
    actor = makeActor({ system: { actionDice: { value: 3, die: 4 }, classLevels: {}, activeFeatNames: [] } });
    const msg = message({
      checkKind: "attack",
      threatConfirmed: true,
      successConfirmed: true,
      attackResolution: { hit: true, targetUuid: tc.targetUuid }
    });
    const control = getCriticalControl(msg);
    assert.ok(control, tc.name);
    assert.equal(control.label, "Activate critical hit…", tc.name);
    assert.match(control.hint ?? "", tc.hintMatch, tc.name);

    await control.run({ shiftKey: true });
    assert.equal(actor.calls.length, 1, tc.name);
    assert.equal(actor.calls[0][0], "activateCritical", tc.name);
    assert.equal(actor.calls[0][1], msg, tc.name);
    assert.deepEqual(
      actor.calls[0][2],
      { kind: "success", preset: tc.preset, beforeDamage: true, effectConfirmed: true },
      tc.name
    );

    // Plain click continues to open the existing activation dialog unchanged.
    actor.calls.length = 0;
    await control.run({ shiftKey: false });
    assert.equal(actor.calls.length, 1, `${tc.name} plain click`);
    assert.equal(actor.calls[0][0], "activateCritical", `${tc.name} plain click`);
    assert.equal(actor.calls[0][2], undefined, `${tc.name} plain click opens dialog`);
  }

  // Shaken II (+1 surcharge) with enough ordinary dice: 2 action dice named in hint, Shift-click commits directly.
  actor = makeActor({
    system: {
      actionDice: { value: 3, die: 4 },
      conditionContext: { shakenGrade: 2 },
      classLevels: {},
      activeFeatNames: []
    }
  });
  const shakenMsg = message({
    checkKind: "attack",
    threatConfirmed: true,
    successConfirmed: true,
    attackResolution: { hit: true, targetUuid: "Actor.specialAlive" }
  });
  const shakenControl = getCriticalControl(shakenMsg);
  assert.match(shakenControl.hint ?? "", /Shift-click.*wounds.*2 action dice.*Shaken II \+1/i);
  await shakenControl.run({ shiftKey: true });
  assert.deepEqual(actor.calls[0][2], {
    kind: "success",
    preset: "hit.wounds",
    beforeDamage: true,
    effectConfirmed: true
  });

  // Shaken II with only 1 ordinary die: cannot cover 2-die cost, no 1-click hint and Shift-click opens dialog.
  actor = makeActor({
    system: {
      actionDice: { value: 1, die: 4 },
      conditionContext: { shakenGrade: 2 },
      classLevels: {},
      activeFeatNames: []
    }
  });
  const shortShaken = getCriticalControl(shakenMsg);
  assert.equal(shortShaken.hint, undefined);
  await shortShaken.run({ shiftKey: true });
  assert.equal(actor.calls[0][2], undefined);
});

test("agent Shift-click critical activation falls back to dialog on ambiguous cases (#911)", async t => {
  const priorFromUuid = globalThis.fromUuidSync;
  const priorUser = game.user;
  t.after(() => {
    globalThis.fromUuidSync = priorFromUuid;
    game.user = priorUser;
  });
  game.user = { isGM: true };

  const target = { type: "agent", uuid: "Actor.specialAlive", system: { vitality: { value: 10 } } };
  globalThis.fromUuidSync = uuid => (uuid === target.uuid ? target : actor);

  const getCriticalControl = msg =>
    rollPipeline
      .chatControls({
        message: msg,
        check: msg.flags.spycraft2,
        actor,
        user: { isGM: true },
        checkKind: msg.flags.spycraft2.checkKind
      })
      .find(c => c.id === "criticalControl");

  const fallbacks = [
    {
      name: "error / critical miss",
      actorOverrides: {},
      check: {
        checkKind: "attack",
        errorConfirmed: true,
        attackResolution: { hit: false, targetUuid: target.uuid }
      }
    },
    {
      name: "skill threat",
      actorOverrides: {},
      check: { checkKind: "skill", threatConfirmed: true, successConfirmed: true }
    },
    {
      name: "missing target",
      actorOverrides: {},
      check: { checkKind: "attack", threatConfirmed: true, successConfirmed: true }
    },
    {
      name: "insufficient ordinary dice",
      actorOverrides: { system: { actionDice: { value: 0, die: 4 }, classLevels: {}, activeFeatNames: [] } },
      check: {
        checkKind: "attack",
        threatConfirmed: true,
        successConfirmed: true,
        attackResolution: { hit: true, targetUuid: target.uuid }
      }
    },
    {
      name: "unrecorded Most Lethal platform confirmation",
      actorOverrides: {
        system: {
          actionDice: { value: 3, die: 4 },
          classLevels: {},
          activeFeatNames: [],
          classOptionSelections: [{ classId: "wheelman", name: "Most Lethal" }]
        }
      },
      check: {
        checkKind: "attack",
        threatConfirmed: true,
        successConfirmed: true,
        attackResolution: { hit: true, targetUuid: target.uuid }
      }
    },
    {
      name: "Cleave Supremacy legacy target confirmation",
      actorOverrides: {
        system: {
          actionDice: { value: 3, die: 4 },
          classLevels: {},
          activeFeatNames: ["Cleave Supremacy"]
        }
      },
      check: {
        checkKind: "attack",
        weaponProficiency: "edged",
        threatConfirmed: true,
        successConfirmed: true,
        attackResolution: { hit: true, targetUuid: target.uuid }
      }
    },
    {
      name: "cover-only hit with resolvable targetUuid",
      actorOverrides: {},
      check: {
        checkKind: "attack",
        threatConfirmed: true,
        successConfirmed: true,
        attackResolution: { hit: true, targetUuid: target.uuid },
        coverAwaiting: {
          basis: { directHits: 0 },
          criticalName: "Crate",
          criticalTarget: { standard: true }
        }
      }
    }
  ];

  for (const tc of fallbacks) {
    actor = makeActor({
      system: { actionDice: { value: 3, die: 4 }, classLevels: {}, activeFeatNames: [] },
      ...tc.actorOverrides
    });
    const msg = message(tc.check);
    const control = getCriticalControl(msg);
    assert.ok(control, tc.name);
    assert.equal(control.hint, undefined, `${tc.name} has no 1-click hint`);
    await control.run({ shiftKey: true });
    assert.equal(actor.calls.length, 1, tc.name);
    assert.equal(actor.calls[0][0], "activateCritical", tc.name);
    assert.equal(actor.calls[0][2], undefined, `${tc.name} falls back to dialog`);
  }

  // Recorded vehicleMounted boolean allows Shift-click even with Wheelman Most Lethal.
  actor = makeActor({
    system: {
      actionDice: { value: 3, die: 4 },
      classLevels: {},
      activeFeatNames: [],
      classOptionSelections: [{ classId: "wheelman", name: "Most Lethal" }]
    }
  });
  const mountedMsg = message({
    checkKind: "attack",
    threatConfirmed: true,
    successConfirmed: true,
    attackContext: { vehicleMounted: true },
    attackResolution: { hit: true, targetUuid: target.uuid }
  });
  const mountedControl = getCriticalControl(mountedMsg);
  assert.match(mountedControl.hint ?? "", /Shift-click.*wounds.*0 action dice/i);
  await mountedControl.run({ shiftKey: true });
  assert.deepEqual(actor.calls[0][2], {
    kind: "success",
    preset: "hit.wounds",
    beforeDamage: true,
    effectConfirmed: true
  });
});

test("Shift-click on NPC attack threat activates standard critical preset in one click (#911)", async t => {
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const priorFromUuid = globalThis.fromUuidSync;
  const priorUser = game.user;
  const priorSettings = game.settings;
  const priorInput = systemDialog.input;
  let gcPoolValue = 4;
  let dialogOpens = 0;
  t.after(() => {
    globalThis.fromUuidSync = priorFromUuid;
    game.user = priorUser;
    game.settings = priorSettings;
    systemDialog.input = priorInput;
  });
  game.user = { isGM: true };
  game.settings = {
    get(_ns, key) {
      if (key === "usagePeriods") return { session: "s1" };
      if (key === "gcActionDice") return { session: "s1", value: gcPoolValue };
      return undefined;
    }
  };
  systemDialog.input = async () => {
    dialogOpens++;
    return null;
  };

  const target = { type: "agent", uuid: "Actor.agentTarget", system: { vitality: { value: 14 } } };
  globalThis.fromUuidSync = uuid => (uuid === target.uuid ? target : actor);

  actor = makeActor({
    type: "npc",
    uuid: "Actor.npcAttacker",
    system: { classLevels: {}, activeFeatNames: [], npcType: "special" }
  });

  const getNpcThreatControl = msg =>
    rollPipeline
      .chatControls({
        message: msg,
        check: msg.flags.spycraft2,
        actor,
        user: { isGM: true },
        checkKind: msg.flags.spycraft2.checkKind
      })
      .find(c => c.label === "Activate threat… (GC dice)");

  const msg = message({
    actorUuid: actor.uuid,
    checkKind: "attack",
    threatConfirmed: true,
    successConfirmed: true,
    attackResolution: { hit: true, targetUuid: target.uuid }
  });
  const control = getNpcThreatControl(msg);
  assert.ok(control);
  assert.match(control.hint ?? "", /Shift-click.*wounds.*1 GC action die/i);

  // Shift-click activates directly with 0 dialogs.
  await control.run({ shiftKey: true });
  assert.equal(dialogOpens, 0);
  assert.equal(actor.calls.length, 1);
  assert.equal(actor.calls[0][0], "activateCritical");
  assert.deepEqual(actor.calls[0][2], {
    preset: "hit.wounds",
    kind: "success",
    payerId: "gc",
    effectConfirmed: true,
    beforeDamage: true
  });

  // Plain click opens the existing activation dialog unchanged.
  actor.calls.length = 0;
  await control.run({ shiftKey: false });
  assert.equal(dialogOpens, 1);
  assert.equal(actor.calls.length, 0);

  // Cover-only hit keeps null/dialog even when attackResolution carries a resolvable targetUuid.
  const coverMsg = message({
    actorUuid: actor.uuid,
    checkKind: "attack",
    threatConfirmed: true,
    successConfirmed: true,
    attackResolution: { hit: true, targetUuid: target.uuid },
    coverAwaiting: {
      basis: { directHits: 0 },
      criticalName: "Crate",
      criticalTarget: { standard: true }
    }
  });
  const coverControl = getNpcThreatControl(coverMsg);
  assert.equal(coverControl.hint, undefined);
  await coverControl.run({ shiftKey: true });
  assert.equal(dialogOpens, 2);
  assert.equal(actor.calls.length, 0);

  // Insufficient GC pool falls back to dialog.
  gcPoolValue = 0;
  const emptyPoolControl = getNpcThreatControl(msg);
  assert.equal(emptyPoolControl.hint, undefined);
  await emptyPoolControl.run({ shiftKey: true });
  assert.equal(dialogOpens, 3);
  assert.equal(actor.calls.length, 0);

  // Corrupted GC pool (counterReview) falls back to dialog.
  gcPoolValue = -1;
  const reviewPoolControl = getNpcThreatControl(msg);
  assert.equal(reviewPoolControl.hint, undefined);
  await reviewPoolControl.run({ shiftKey: true });
  assert.equal(dialogOpens, 4);
  assert.equal(actor.calls.length, 0);

  // Swapped skipRollDialogs setting: plain click activates immediately, Shift-click opens dialog, hint flips.
  gcPoolValue = 4;
  const priorGet = game.settings.get;
  game.settings.get = (ns, key) => (key === "skipRollDialogs" ? true : priorGet(ns, key));
  const swappedControl = getNpcThreatControl(msg);
  assert.match(swappedControl.hint ?? "", /^Click activates immediately:.*1 GC action die.*Shift-click to open/i);
  await swappedControl.run({ shiftKey: false });
  assert.equal(dialogOpens, 4);
  assert.equal(actor.calls.length, 1);
  actor.calls.length = 0;
  await swappedControl.run({ shiftKey: true });
  assert.equal(dialogOpens, 5);
  assert.equal(actor.calls.length, 0);
});
