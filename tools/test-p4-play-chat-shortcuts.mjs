/**
 * Workstream P4 of docs/design/player-experience.md (§6): Chat focus on a roll, the Skills filters, hotbar macros,
 * GC check requests and their derived Rolled state, the multi-agent Choose action dialog and an owner's undo.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const notices = [];
globalThis.ui = {
  notifications: {
    info: text => notices.push(["info", text]),
    warn: text => notices.push(["warn", text]),
    error: text => notices.push(["error", text])
  }
};
globalThis.foundry = { utils: { escapeHTML, randomID: () => "rid" } };
globalThis.game = {
  user: { id: "pat", isGM: false },
  users: [],
  i18n: { localize: String, lang: "en" },
  settings: { get: () => null },
  messages: []
};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };

const { focusChatForRoll, isOwnCharacterRoll } = await import("../module/apps/chat-focus.mjs");
const { rollFromMacro, onHotbarDrop } = await import("../module/apps/hotbar.mjs");
const {
  requestRolls,
  requestStatus,
  waitingCheckRequests,
  requestLineExpiry,
  supersededTeamRoll,
  requestNotice,
  answerCheckRequest,
  rolledLine
} = await import("../module/apps/gc/request-check.mjs");
const { skillFilterActive, showAllSkills, forgetSkillFilterRestore, markPlayTabWaiting } =
  await import("../module/sheets/agent-ux.mjs");
const { chooseAgentStep, playsAgent, agentSteps } = await import("../module/apps/keybindings.mjs");
const { ownerVoidRefusal, ownerVoidsHere, actionDieVoidRefusal, voidActionDieRoll, voidCardSpend, waitsForGC } =
  await import("../module/documents/actor/roll-spends.mjs");
const { rollRecord, rollPatch, rollBalance } = await import("../module/rules/roll-ledger.mjs");
const { actionDieBoostPlan } = await import("../module/rules/action-dice.mjs");
const { undoOwnSpend, undoOwnActionDie, ownUndoableSpends } = await import("../module/apps/owner-undo.mjs");
const { handleRelay } = await import("../module/apps/gc-relay.mjs");

test("a player's own character roll brings Chat forward unless they turned it off or popped the log out", () => {
  const roll = { rolls: [{}], flags: { spycraft2: { actorUuid: "Actor.a", checkKind: "skill" } } };
  const calls = [];
  const sidebar = expanded => ({
    expanded,
    toggleExpanded: value => calls.push(["expand", value]),
    changeTab: (tab, group) => calls.push([tab, group])
  });
  const user = { id: "pat", isGM: false };
  assert.equal(isOwnCharacterRoll(roll, "pat", user), true);
  // Already expanded on another tab: the tab still changes.
  assert.equal(focusChatForRoll(roll, "pat", { user, ui: { sidebar: sidebar(true) }, enabled: true }), true);
  assert.deepEqual(calls.splice(0), [["chat", "primary"]]);
  assert.equal(focusChatForRoll(roll, "pat", { user, ui: { sidebar: sidebar(false) }, enabled: true }), true);
  assert.deepEqual(calls.splice(0), [
    ["expand", true],
    ["chat", "primary"]
  ]);
  // Someone else's roll, a plain chat line, the GC, the opt-out and a popped-out log all leave the sidebar alone.
  for (const [message, userId, options] of [
    [roll, "robin", { user, ui: { sidebar: sidebar(true) }, enabled: true }],
    [{ rolls: [], flags: {} }, "pat", { user, ui: { sidebar: sidebar(true) }, enabled: true }],
    [roll, "gc", { user: { id: "gc", isGM: true }, ui: { sidebar: sidebar(true) }, enabled: true }],
    [roll, "pat", { user, ui: { sidebar: sidebar(true) }, enabled: false }],
    [roll, "pat", { user, ui: { sidebar: sidebar(true), chat: { popout: { rendered: true } } }, enabled: true }]
  ])
    assert.equal(focusChatForRoll(message, userId, options), false);
  assert.deepEqual(calls, []);
});

test("a skill macro is named for its agent, and a macro whose target is gone says so", async () => {
  const made = [];
  globalThis.CONFIG = { SPYCRAFT: { skills: { notice: { key: "notice", name: "Notice" } } } };
  globalThis.Macro = { create: async data => (made.push(data), data) };
  game.macros = [];
  game.user.assignHotbarMacro = async () => null;
  globalThis.fromUuidSync = uuid => (uuid === "Actor.vector" ? { name: "Vector" } : null);
  // The dragged text of a Play button carries its bonus: the macro takes the skill's own name.
  onHotbarDrop(null, { type: "spycraft2.skill", actorUuid: "Actor.vector", skill: "notice", name: "Notice +7" }, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(made[0].name, "Vector: Notice");

  const rolled = [];
  const owned = { isOwner: true, rollSkill: async (...args) => rolled.push(args) };
  globalThis.fromUuid = async uuid => {
    if (uuid === "Actor.owned") return owned;
    if (uuid === "Actor.theirs") return { isOwner: false };
    if (uuid === "Actor.broken") throw new Error("no such scene");
    return null;
  };
  notices.length = 0;
  await rollFromMacro({ actorUuid: "Actor.gone", skill: "notice" }, {});
  await rollFromMacro({ actorUuid: "Actor.broken", skill: "notice" }, {});
  await rollFromMacro({ itemUuid: "Actor.gone.Item.w" }, {});
  await rollFromMacro({ actorUuid: "Actor.theirs", skill: "notice" }, {});
  assert.deepEqual(
    notices.map(([, text]) => text),
    [
      "That character or item is no longer available on this scene.",
      "That character or item is no longer available on this scene.",
      "That character or item is no longer available on this scene.",
      "You do not own that character."
    ]
  );
  assert.equal(rolled.length, 0);
  await rollFromMacro({ actorUuid: "Actor.owned", skill: "notice" }, { shiftKey: true });
  assert.deepEqual(rolled, [["notice", null, { quick: true }]]);
});

test("the Skills filters are put aside by All skills and come back once", () => {
  assert.equal(skillFilterActive({ search: "  ", trainedOnly: false }), false);
  assert.equal(skillFilterActive({ search: "not" }), true);
  assert.equal(skillFilterActive({ trainedOnly: true }), true);
  assert.equal(skillFilterActive(null), false);
  globalThis.Event = class {
    constructor(type) {
      this.type = type;
    }
  };
  const events = [];
  const search = { value: "not", dispatchEvent: event => events.push(event.type) },
    trained = { checked: true },
    restore = { hidden: false };
  const element = {
    querySelector: selector =>
      ({ ".skill-search": search, ".trained-filter": trained, ".skill-restore": restore })[selector] ?? null
  };
  const state = { _skillSearch: "not", _trainedOnly: true, _skillFilterRestore: null };
  assert.equal(showAllSkills(element, state), search);
  assert.deepEqual(state._skillFilterRestore, { search: "not", trainedOnly: true });
  assert.deepEqual([search.value, trained.checked, state._skillSearch, state._trainedOnly], ["", false, "", false]);
  assert.deepEqual(events, ["input"]);
  // With nothing narrowing the list there is nothing to bring back, and an earlier snapshot is not replaced.
  showAllSkills(element, state);
  assert.deepEqual(state._skillFilterRestore, { search: "not", trainedOnly: true });
  forgetSkillFilterRestore(element, state);
  assert.equal(state._skillFilterRestore, null);
  assert.equal(restore.hidden, true);
  const clean = { _skillSearch: "", _trainedOnly: false, _skillFilterRestore: null };
  showAllSkills(element, clean);
  assert.equal(clean._skillFilterRestore, null);
});

test("a step waiting on Play marks the Play tab's label and clears again", () => {
  const classes = new Set(),
    attributes = new Map();
  const tab = {
    dataset: {},
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: key => attributes.delete(key)
  };
  const element = { querySelector: selector => (selector.includes('[data-tab="play"]') ? tab : null) };
  assert.equal(markPlayTabWaiting(element, 2), true);
  assert.ok(classes.has("sc2-tab-waiting"));
  assert.equal(tab.dataset.sc2Waiting, "2");
  assert.equal(attributes.get("aria-description"), "2 steps are waiting on this tab.");
  assert.equal(markPlayTabWaiting(element, 0), false);
  assert.equal(classes.size, 0);
  assert.equal(attributes.size, 0);
  assert.equal(markPlayTabWaiting({ querySelector: () => null }, 1), false);
});

test("a check request reads who has rolled from the roll cards, and never from a change to its own card", async () => {
  const ana = { uuid: "Actor.ana", name: "Ana", type: "agent", isOwner: true },
    ben = { uuid: "Actor.ben", name: "Ben", type: "agent", isOwner: false };
  const actorFor = uuid => ({ [ana.uuid]: ana, [ben.uuid]: ben })[uuid] ?? null;
  globalThis.fromUuidSync = actorFor;
  const request = {
    id: "req1",
    timestamp: 1000,
    author: { id: "gc", isGM: true },
    flags: {
      spycraft2: {
        checkRequest: { id: "rq", skill: "notice", skillName: "Notice", actorUuids: [ana.uuid, ben.uuid] }
      }
    }
  };
  const frozen = JSON.stringify(request);
  const user = { id: "pat", isGM: false };
  assert.match(
    requestNotice(request, { user, actorFor, key: "Alt+Enter" }),
    /asks Ana for a Notice check. Press Alt\+Enter/
  );
  assert.equal(requestNotice(request, { user: { id: "gc", isGM: true }, actorFor }), null);
  assert.equal(
    requestNotice(
      {
        ...request,
        flags: { spycraft2: { checkRequest: { ...request.flags.spycraft2.checkRequest, actorUuids: [ben.uuid] } } }
      },
      { user, actorFor }
    ),
    null
  );

  let messages = [request];
  assert.deepEqual(
    waitingCheckRequests(ana, { user, messages, now: 2000 }).map(({ messageId, label }) => [messageId, label]),
    [["req1", "Roll Notice"]]
  );
  // Not this player's agent, the GC's own view, and a request older than the hour are all left off the Play tab.
  assert.deepEqual(waitingCheckRequests(ben, { user, messages, now: 2000 }), []);
  assert.deepEqual(waitingCheckRequests(ana, { user: { isGM: true }, messages, now: 2000 }), []);
  assert.deepEqual(waitingCheckRequests(ana, { user, messages, now: 1000 + 61 * 60 * 1000 }), []);
  // An idle sheet is redrawn when the hour is up: the line says when that is, counted from the request's own time.
  const [standing] = waitingCheckRequests(ana, { user, messages, now: 2000 });
  assert.equal(standing.expiresAt, request.timestamp + 60 * 60 * 1000);
  assert.equal(requestLineExpiry([standing], 2000), standing.expiresAt - 2000);
  assert.equal(requestLineExpiry([standing, { expiresAt: 2500 }], 2000), 500, "the first to end sets the timer");
  assert.equal(requestLineExpiry([standing], standing.expiresAt + 5), 0, "never a negative wait");
  assert.equal(requestLineExpiry([], 2000), null);

  // Ana's roll card names the request; one for another request, or by an agent not asked, does not count.
  const anaRoll = { id: "r1", flags: { spycraft2: { actorUuid: ana.uuid, checkRequestId: "rq", checkKind: "skill" } } };
  messages = [
    request,
    { id: "r0", flags: { spycraft2: { actorUuid: ana.uuid, checkRequestId: "other" } } },
    { id: "r2", flags: { spycraft2: { actorUuid: "Actor.stranger", checkRequestId: "rq" } } },
    anaRoll
  ];
  assert.deepEqual([...requestRolls(request, messages).keys()], [ana.uuid]);
  assert.deepEqual(
    requestStatus(request, { messages, actorFor }).map(({ name, rolled, open }) => [name, rolled, open]),
    [
      ["Ana", true, false],
      ["Ben", false, true]
    ]
  );
  assert.deepEqual(waitingCheckRequests(ana, { user, messages, now: 2000 }), []);
  assert.equal(rolledLine("Ana"), "✓ Rolled by Ana — GC reads the result against the DC");
  assert.equal(JSON.stringify(request), frozen, "the request card itself is never written");

  // A team check has one roll: once it is made, the tied member is released too.
  const team = structuredClone(request);
  team.flags.spycraft2.checkRequest.team = "highest";
  assert.deepEqual(
    requestStatus(team, { messages, actorFor }).map(({ rolled, open }) => [rolled, open]),
    [
      [true, false],
      [false, false]
    ]
  );

  // Two tied members can each post a roll in the same instant. The first in the log stands, and the later one is
  // told which: on an ordinary request each agent's own roll counts, so none is marked.
  const benRoll = { id: "r3", flags: { spycraft2: { actorUuid: ben.uuid, checkRequestId: "rq", checkKind: "skill" } } };
  assert.equal(supersededTeamRoll(benRoll, [team, anaRoll, benRoll]), anaRoll);
  assert.equal(supersededTeamRoll(anaRoll, [team, anaRoll, benRoll]), null, "the first roll is the team's");
  assert.equal(supersededTeamRoll(benRoll, [team, benRoll]), null, "the only roll left stands once the other is gone");
  assert.equal(supersededTeamRoll(benRoll, [request, anaRoll, benRoll]), null, "not a team check");
  assert.equal(supersededTeamRoll(benRoll, [anaRoll, benRoll]), null, "the request card is gone");
  assert.equal(supersededTeamRoll(request, [team, anaRoll, benRoll]), null);

  // Answering stamps the request's id on the roll, honours Shift, and refuses a second roll for the same agent.
  const rolled = [];
  ana.rollSkill = async (...args) => (rolled.push(args), { id: "new" });
  game.messages = [request];
  await answerCheckRequest(request, ana, { shiftKey: true });
  assert.deepEqual(
    rolled.map(([skill, ability, { checkRequestRefusal, ...options }]) => [skill, ability, options]),
    [["notice", null, { quick: true, checkRequestId: "rq" }]]
  );
  // The roll asks again once its dialog is answered: open now, closed once this agent's roll is among the cards.
  const { checkRequestRefusal } = rolled[0][2];
  assert.equal(checkRequestRefusal(), null);
  game.messages = messages;
  assert.equal(checkRequestRefusal(), "Ana has already rolled this check.");

  // A team check with two tied members, both with the dialog open: the second to submit finds the roll made.
  const bea = { uuid: "Actor.bea", name: "Bea", type: "agent", isOwner: true };
  globalThis.fromUuidSync = uuid => (uuid === bea.uuid ? bea : actorFor(uuid));
  const tied = {
    id: "req2",
    timestamp: 1000,
    author: { id: "gc", isGM: true },
    flags: {
      spycraft2: {
        checkRequest: {
          id: "tq",
          skill: "notice",
          skillName: "Notice",
          team: "highest",
          actorUuids: [ana.uuid, bea.uuid]
        }
      }
    }
  };
  const open = [];
  let release;
  const held = new Promise(resolve => (release = resolve));
  ana.rollSkill = bea.rollSkill = async (skill, ability, options) => {
    open.push(options.checkRequestRefusal);
    await held;
    return null;
  };
  game.messages = [tied];
  notices.length = 0;
  const first = answerCheckRequest(tied, ana, {});
  // On one client the team's roll is one dialog: the tied teammate's press is told so and opens nothing.
  assert.equal(await answerCheckRequest(tied, bea, {}), null);
  assert.equal(notices.at(-1)[1], "The team's roll for this check is already open.");
  assert.equal(open.length, 1);
  assert.equal(open[0](), null);
  // On another client the teammate's dialog is open too: once one roll is among the cards, theirs is refused.
  const anaRolled = {
      id: "t1",
      speaker: { alias: "Ana" },
      flags: { spycraft2: { actorUuid: ana.uuid, checkRequestId: "tq" } }
    },
    beaRolled = {
      id: "t2",
      speaker: { alias: "Bea" },
      flags: { spycraft2: { actorUuid: bea.uuid, checkRequestId: "tq" } }
    };
  game.messages = [tied, anaRolled];
  assert.equal(open[0](), "Ana has already rolled this check.");
  release();
  await first;
  await answerCheckRequest(tied, bea, {});
  assert.equal(notices.at(-1)[1], "The team's roll for this check is already made.");
  // Both posted in the same moment after all: the first card in the log is the team's roll for everyone.
  assert.deepEqual([...requestRolls(tied, [tied, anaRolled, beaRolled]).keys()], [ana.uuid]);
  assert.deepEqual(
    requestStatus(tied, { messages: [tied, beaRolled, anaRolled] }).map(({ rolled, open }) => [rolled, open]),
    [
      [false, false],
      [true, false]
    ]
  );
  globalThis.fromUuidSync = actorFor;
  ana.rollSkill = async (...args) => (rolled.push(args), { id: "new" });
  game.messages = messages;
  notices.length = 0;
  await answerCheckRequest(request, ana, {});
  assert.equal(notices.at(-1)[1], "Ana has already rolled this check.");
  await answerCheckRequest(request, ben, {});
  assert.equal(notices.at(-1)[1], "That check request no longer waits for this agent.");
  assert.equal(rolled.length, 1);
  game.messages = [];
});

test("only a recent request that can tell when it is rolled is the shortcut's next step", async () => {
  const { requestTakesKey, REQUEST_WINDOW_MS } = await import("../module/apps/gc/request-state.mjs");
  const now = 10 * REQUEST_WINDOW_MS,
    card = (checkRequest, timestamp) => ({
      timestamp,
      author: { id: "gc", isGM: true },
      flags: { spycraft2: { checkRequest } }
    });
  assert.equal(requestTakesKey(card({ id: "rq", skill: "notice" }, now - 1000), now), true);
  // Asked more than an hour ago and never rolled: the table has moved on, and the key goes to the real next step.
  assert.equal(requestTakesKey(card({ id: "rq", skill: "notice" }, now - REQUEST_WINDOW_MS - 1), now), false);
  // A card from before requests carried an id can never show as rolled, so it never takes the key.
  assert.equal(requestTakesKey(card({ skill: "notice" }, now - 1000), now), false);
  assert.equal(requestTakesKey({ flags: { spycraft2: { actorUuid: "Actor.a" } } }, now), false);
  assert.equal(requestTakesKey(null, now), false);
});

test("a request card counts only when a GC wrote it (#650)", async () => {
  const { requestOf, requestTakesKey } = await import("../module/apps/gc/request-state.mjs");
  const { renderCheckRequest, installCheckRequests } = await import("../module/apps/gc/request-check.mjs");
  const ana = { uuid: "Actor.ana", name: "Ana", type: "agent", isOwner: true, testUserPermission: () => false };
  const actorFor = uuid => (uuid === ana.uuid ? ana : null);
  const user = { id: "pat", isGM: false };
  const checkRequest = { id: "rq", skill: "notice", skillName: "Notice", actorUuids: [ana.uuid] };
  const now = Date.now();
  const card = author => ({
    id: "req",
    timestamp: now,
    ...(author === undefined ? {} : { author }),
    flags: { spycraft2: { checkRequest } }
  });
  const byGC = card({ id: "gc", isGM: true });
  // Any player may post a card with this flag. Foundry sets the author on the server, so the author is the test:
  // another player, a user who no longer exists, and an author that is no user at all are all refused.
  const others = [card({ id: "robin", isGM: false }), card(null), card(undefined), card("gc"), card({ id: "gc" })];

  // A page small enough to show what is drawn under a card.
  const kept = { document: globalThis.document, HTMLElement: globalThis.HTMLElement, on: globalThis.Hooks.on };
  const saved = { messages: game.messages, fromUuidSync: globalThis.fromUuidSync };
  globalThis.HTMLElement = class {};
  const element = () => {
    const node = {
      dataset: {},
      children: [],
      append: (...kids) => node.children.push(...kids),
      addEventListener() {},
      querySelector: () => null,
      get childElementCount() {
        return node.children.length;
      }
    };
    return node;
  };
  globalThis.document = { createElement: element };
  const drawn = message => {
    const content = element(),
      root = new globalThis.HTMLElement();
    root.querySelector = () => content;
    renderCheckRequest(message, root);
    return content.children.flatMap(holder => holder.children).map(child => child.textContent);
  };
  const hooks = [];
  globalThis.Hooks.on = (name, fn) => hooks.push([name, fn]);
  installCheckRequests();
  const arrive = message => {
    notices.length = 0;
    for (const [name, fn] of hooks) if (name === "createChatMessage") fn(message, {}, "robin");
    return notices.map(([, text]) => text);
  };
  globalThis.fromUuidSync = actorFor;
  try {
    for (const other of others) {
      game.messages = [other];
      assert.equal(requestOf(other), null);
      assert.equal(requestTakesKey(other, now), false, "the shortcut does not take it for a step");
      assert.equal(requestNotice(other, { user, actorFor, key: "Alt+Enter" }), null);
      assert.deepEqual(arrive(other), [], "nothing is said when it arrives");
      assert.deepEqual(drawn(other), [], "no roll button under it");
      assert.deepEqual(requestStatus(other, { messages: [other], actorFor }), []);
      assert.deepEqual(waitingCheckRequests(ana, { user, messages: [other], now }), [], "no line on the Play tab");
      await answerCheckRequest(other, ana, {});
      assert.equal(notices.at(-1)[1], "That check request no longer waits for this agent.");
      // A roll that names such a card answers nothing, and is never marked as a team's extra roll.
      const roll = { id: "r1", flags: { spycraft2: { actorUuid: ana.uuid, checkRequestId: "rq" } } };
      assert.equal(requestRolls(other, [other, roll]).size, 0);
      assert.equal(
        supersededTeamRoll({ id: "r2", flags: roll.flags }, [
          { ...other, flags: { spycraft2: { checkRequest: { ...checkRequest, team: "highest" } } } },
          roll
        ]),
        null
      );
    }
    // The same card from a GC is a request in every one of those places.
    game.messages = [byGC];
    assert.equal(requestOf(byGC), checkRequest);
    assert.equal(requestTakesKey(byGC, now), true);
    assert.deepEqual(arrive(byGC), [
      "The GC asks Ana for a Notice check. Roll it from the card in Chat or the Play tab."
    ]);
    assert.deepEqual(drawn(byGC), ["Roll Notice: Ana"]);
    assert.equal(waitingCheckRequests(ana, { user, messages: [byGC], now }).length, 1);
  } finally {
    globalThis.document = kept.document;
    globalThis.HTMLElement = kept.HTMLElement;
    globalThis.Hooks.on = kept.on;
    game.messages = saved.messages;
    globalThis.fromUuidSync = saved.fromUuidSync;
    notices.length = 0;
  }
});

test("the shortcut never acts for a teammate's agent while that teammate is connected", () => {
  const pat = { id: "pat", isGM: false, active: true },
    robin = { id: "robin", isGM: false, active: true },
    gc = { id: "gc", isGM: true, active: true };
  const agent = (uuid, owners) => ({
    uuid,
    type: "agent",
    isOwner: owners.includes("pat"),
    testUserPermission: user => owners.includes(user.id)
  });
  const own = agent("Actor.own", ["pat"]),
    shared = agent("Actor.shared", ["pat", "robin"]),
    theirs = agent("Actor.theirs", ["robin"]);
  const table = [pat, robin, gc];
  assert.equal(playsAgent(own, pat, table), true);
  // Owner on Robin's agent, to cover when Robin is away: not Pat's to roll for while Robin is here.
  assert.equal(playsAgent(shared, pat, table), false);
  assert.equal(playsAgent(shared, pat, [pat, { ...robin, active: false }, gc]), true);
  // Unless it is the character assigned to Pat.
  assert.equal(playsAgent(shared, { ...pat, character: shared }, table), true);
  assert.equal(playsAgent(theirs, pat, table), false);
  assert.equal(playsAgent({ ...own, type: "npc" }, pat, table), false);

  // The same holds for what Choose action offers: a save card for the shared agent is not a step of Pat's.
  const users = game.users,
    messages = game.messages;
  const button = {
    dataset: { rollControl: "rollDamageSave" },
    textContent: "Roll save",
    disabled: false,
    matches: () => true,
    getClientRects: () => [1]
  };
  const saveCard = (id, actorUuid) => ({
    message: { id, flags: { spycraft2: { actorUuid, damageSave: { dc: 12 } } } },
    card: { dataset: { messageId: id }, querySelectorAll: () => [button] }
  });
  const cards = [saveCard("m1", shared.uuid), saveCard("m2", own.uuid)];
  game.messages = { get: id => cards.find(entry => entry.message.id === id)?.message };
  game.users = table;
  const offered = () =>
    agentSteps("button", { user: pat, actors: [own, shared, theirs], cards: cards.map(entry => entry.card) }).map(
      step => step.actorUuid
    );
  assert.deepEqual(offered(), [own.uuid]);
  game.users = [pat, { ...robin, active: false }, gc];
  assert.deepEqual(offered().sort(), [own.uuid, shared.uuid].sort());
  game.users = users;
  game.messages = messages;
});

test("Choose action looks the chosen agent's step up again and never presses another in its place", async () => {
  const alpha = { id: "a1", uuid: "Actor.a1", name: "Alpha", type: "agent", isOwner: true },
    bravo = { id: "a2", uuid: "Actor.a2", name: "Bravo", type: "agent", isOwner: true };
  const steps = [
    { actor: alpha, actorUuid: alpha.uuid, kind: "request", messageId: "m1", label: "Roll Notice: Alpha", button: {} },
    { actor: bravo, actorUuid: bravo.uuid, kind: "save", messageId: "m2", label: "Roll save", button: {} }
  ];
  const previous = globalThis.foundry;
  let pick = null,
    shown = null;
  const stub = () => {
    globalThis.foundry = {
      ...previous,
      applications: {
        api: {
          DialogV2: {
            wait: async opts => {
              shown = opts;
              const buttons = steps.map(step => {
                const listeners = {};
                return {
                  dataset: { actorKey: step.actorUuid },
                  addEventListener: (type, run) => (listeners[type] = run),
                  focus() {},
                  click: () => listeners.click()
                };
              });
              const dialog = {
                close() {},
                element: {
                  querySelectorAll: () => buttons,
                  querySelector: () => buttons[0]
                }
              };
              opts.render?.(null, dialog);
              buttons.find(button => button.dataset.actorKey === pick)?.click();
              return "cancel";
            }
          }
        }
      }
    };
  };
  try {
    stub();
    const taken = [];
    const take = step => taken.push(step.actorUuid);
    pick = bravo.uuid;
    const done = await chooseAgentStep("button", steps, { find: () => steps, take });
    assert.equal(done.actorUuid, bravo.uuid);
    assert.deepEqual(taken, [bravo.uuid]);
    assert.equal(shown.window.title, "Choose action");
    assert.match(shown.content, /Roll Notice: Alpha/);
    assert.match(shown.content, /Roll save/);

    // The chosen step went away while the dialog was open: Alpha's is still there, and is not pressed instead.
    notices.length = 0;
    const gone = await chooseAgentStep("button", steps, { find: () => [steps[0]], take });
    assert.equal(gone, null);
    assert.deepEqual(taken, [bravo.uuid]);
    assert.equal(notices.at(-1)[1], "That step is no longer waiting for Bravo. Nothing was pressed.");
    // The card's main step became a different control while the dialog was open: it is not pressed in its place.
    const withControl = steps.map(step => ({ ...step, control: "targetCheckDefense:" }));
    const changed = await chooseAgentStep("button", withControl, {
      find: () => [withControl[0], { ...withControl[1], control: "boostControl:" }],
      take
    });
    assert.equal(changed, null);
    const relabelled = await chooseAgentStep("button", withControl, {
      find: () => [withControl[0], { ...withControl[1], label: "Settle damage" }],
      take
    });
    assert.equal(relabelled, null);
    assert.deepEqual(taken, [bravo.uuid]);
    // The agent was handed to someone else meanwhile.
    const lost = await chooseAgentStep("button", steps, {
      find: () => [steps[0], { ...steps[1], actor: { ...bravo, isOwner: false } }],
      take
    });
    assert.equal(lost, null);
    // Escape, or Cancel: nothing is pressed.
    pick = null;
    assert.equal(await chooseAgentStep("button", steps, { find: () => steps, take }), null);
    assert.deepEqual(taken, [bravo.uuid]);
  } finally {
    globalThis.foundry = previous;
  }
});

/** A roll card with one spent boost by `spender`, in the session and story scene now running. */
function spendFixture({ author = true, rollerOwned = true, spenderOwned = true } = {}) {
  const periods = { session: "s1", scene: "sc1" };
  const makeActor = (uuid, name, isOwner, dice = 2) => {
    let value = dice;
    return {
      uuid,
      name,
      isOwner,
      usagePeriods: periods,
      testUserPermission: (user, level) => level === "OWNER" && (user.isGM || user.owns?.includes(uuid)),
      system: { _source: {}, actionDice: { value: dice, die: 6 } },
      flags: { spycraft2: { actionDiePayments: {} } },
      updates: [],
      async update(patch) {
        this.updates.push(patch);
        value = patch["system.actionDice.value"] ?? value;
        for (const [key, data] of Object.entries(patch)) {
          const path = key.split("."),
            field = path.pop();
          const holder = path.reduce((obj, part) => (obj[part] ??= {}), this);
          // Foundry's "-=" key takes the named key off.
          if (field.startsWith("-=")) delete holder[field.slice(2)];
          else holder[field] = data;
        }
        this.system.actionDice.value = rollBalance(this, value);
      }
    };
  };
  const roller = makeActor("Actor.roller", "Roller", rollerOwned);
  const spender = spenderOwned === "same" ? roller : makeActor("Actor.spender", "Spender", !!spenderOwned);
  const actors = { [roller.uuid]: roller, [spender.uuid]: spender };
  globalThis.fromUuidSync = uuid => actors[uuid] ?? null;
  const message = {
    id: "rollId",
    uuid: "ChatMessage.rollId",
    isAuthor: author,
    flags: {
      spycraft2: {
        actorUuid: roller.uuid,
        checkKind: "skill",
        rawTotal: 10,
        effectiveTotal: 10,
        naturalDie: 10,
        actionDiceAllowed: true,
        storySceneId: "sc1",
        rollSession: "s1"
      }
    },
    async update(patch) {
      Object.assign(this.flags.spycraft2, patch["flags.spycraft2"]);
    }
  };
  return { roller, spender, message, periods };
}
async function spendOn(actor, message, id) {
  const plan = actionDieBoostPlan(actor.system, message.flags.spycraft2);
  const record = rollRecord(
    actor,
    message,
    {
      cost: 1,
      payments: [{ count: 1, bonusPoolId: "" }],
      allocations: [{ scope: "boost", count: 1, bonusPoolId: "" }]
    },
    { id, plan, purpose: "Check boost", faces: [4] }
  );
  await actor.update(rollPatch(actor, record));
  if (actor.uuid !== message.flags.spycraft2.actorUuid)
    message.flags.spycraft2.rollPayers = { ...(message.flags.spycraft2.rollPayers ?? {}), [id]: actor.uuid };
  return record;
}

test("an owner undoes their own boost only while the roll is open in the same session and story scene", async () => {
  const pat = { id: "pat", name: "Pat", isGM: false, owns: ["Actor.roller"] };
  game.user = pat;
  game.settings = { get: () => true };
  const { roller, message, periods } = spendFixture({ spenderOwned: "same" });
  game.messages = [message];
  const record = await spendOn(roller, message, "boost1");
  assert.equal(record.storySceneId, "sc1", "a spend is stamped with its story scene");
  assert.equal(roller.system.actionDice.value, 1);
  assert.equal(ownerVoidRefusal(message, roller.uuid, "boost1", pat), null);
  assert.deepEqual(
    ownUndoableSpends(message, pat).map(({ id, count, name }) => [id, count, name]),
    [["boost1", 1, "Roller"]]
  );
  // Another player, the next story scene, the next session, a GC ruling and a result used elsewhere all close it.
  assert.match(
    ownerVoidRefusal(message, roller.uuid, "boost1", { id: "robin", owns: [] }),
    /Only the player who spent/
  );
  periods.scene = "sc2";
  assert.match(ownerVoidRefusal(message, roller.uuid, "boost1", pat), /story scene has moved on/);
  periods.scene = "sc1";
  periods.session = "s2";
  assert.match(ownerVoidRefusal(message, roller.uuid, "boost1", pat), /earlier session/);
  periods.session = "s1";
  message.flags.spycraft2.resolved = true;
  assert.match(ownerVoidRefusal(message, roller.uuid, "boost1", pat), /only the GC can undo/);
  assert.deepEqual(ownUndoableSpends(message, pat), []);
  await assert.rejects(undoOwnSpend(message, roller.uuid, "boost1"), /only the GC can undo/);
  message.flags.spycraft2.resolved = false;
  game.messages = [message, { id: "other", flags: { spycraft2: { opposedBy: message.uuid, checkKind: "skill" } } }];
  assert.match(ownerVoidRefusal(message, roller.uuid, "boost1", pat), /only the GC can undo/);
  game.messages = [message];
  // A card from before rolls carried their story scene cannot show it is still open.
  const legacy = { ...message, flags: { spycraft2: { ...message.flags.spycraft2, storySceneId: undefined } } };
  assert.match(ownerVoidRefusal(legacy, roller.uuid, "boost1", pat), /story scene has moved on/);

  // Open again: the owner's own client returns the die and notes it in the rule-override log under the owner.
  await undoOwnSpend(message, roller.uuid, "boost1");
  assert.equal(roller.system.actionDice.value, 2);
  assert.equal(roller.flags.spycraft2.actionDiePayments.boost1.state, "void");
  const logged = Object.values(roller.flags.spycraft2.exceptionLog ?? {});
  assert.equal(logged.length, 1);
  assert.deepEqual(
    [logged[0].category, logged[0].role, logged[0].userId, logged[0].before, logged[0].after],
    ["dice", "Owner", "pat", 1, 2]
  );
  await assert.rejects(undoOwnSpend(message, roller.uuid, "boost1"), /only the GC can undo/);

  // With the GC's log for action dice turned off, the undo still works and nothing is noted.
  game.settings = { get: (_scope, key) => key !== "exceptionLogDice" };
  await spendOn(roller, message, "boost2");
  await undoOwnSpend(message, roller.uuid, "boost2");
  assert.equal(Object.keys(roller.flags.spycraft2.exceptionLog).length, 1);
  game.settings = { get: () => null };
});

test("a boost on another user's roll is undone by the GC's client, and refused whole with no GC connected", async () => {
  const pat = { id: "pat", name: "Pat", isGM: false, owns: ["Actor.spender"], can: () => true };
  const gc = { id: "gc", name: "GC", isGM: true };
  game.user = pat;
  game.settings = { get: () => true };
  // Pat's agent boosted Robin's roll: Pat neither wrote the card nor owns its roller.
  const { roller, spender, message } = spendFixture({ author: false, rollerOwned: false, spenderOwned: true });
  game.messages = { get: id => (id === message.id ? message : null), values: () => [message].values() };
  await spendOn(spender, message, "gift");
  assert.equal(spender.system.actionDice.value, 1);
  assert.equal(ownerVoidRefusal(message, spender.uuid, "gift", pat), null);
  assert.equal(ownerVoidsHere(message, pat), false);

  // No GC connected: refused before anything is written.
  game.users = { activeGM: null, get: () => null };
  const writes = spender.updates.length;
  await assert.rejects(undoOwnSpend(message, spender.uuid, "gift"), new RegExp(waitsForGC()));
  // The ledger's own entry point refuses the same way, should anything call it directly.
  await assert.rejects(voidCardSpend(message, spender.uuid, "gift"), new RegExp(waitsForGC()));
  assert.equal(spender.updates.length, writes);
  assert.equal(spender.system.actionDice.value, 1);
  assert.equal(spender.flags.spycraft2.actionDiePayments.gift.state, "spent");

  // A GC connected: the request goes to the GC's client, which checks the player's claim and makes the change with
  // no question put in chat. The roll's owner cannot take back another player's spend through it.
  const asked = [];
  const users = { pat, gc, robin: { id: "robin", name: "Robin", isGM: false, owns: ["Actor.roller"] } };
  const gcClient = async (query, payload) => {
    asked.push(payload.action);
    const sender = game.user;
    game.user = gc;
    roller.isOwner = spender.isOwner = true;
    try {
      return await handleRelay(payload, { user: { id: sender.id } });
    } finally {
      game.user = sender;
    }
  };
  game.users = { activeGM: { id: "gc", query: gcClient }, get: id => users[id] ?? null };
  let created = 0;
  globalThis.ChatMessage = { create: async () => (created++, {}) };
  game.user = users.robin;
  await assert.rejects(undoOwnSpend(message, spender.uuid, "gift"), /Only the player who spent/);
  game.user = pat;
  await undoOwnSpend(message, spender.uuid, "gift");
  assert.deepEqual(asked, ["undoOwnSpend"]);
  assert.equal(created, 0, "no Allow card is posted for the GC");
  assert.equal(spender.system.actionDice.value, 2);
  assert.equal(spender.flags.spycraft2.actionDiePayments.gift.state, "void");
  const logged = Object.values(spender.flags.spycraft2.exceptionLog ?? {});
  assert.deepEqual([logged[0]?.role, logged[0]?.userId, logged[0]?.userName], ["Owner", "pat", "Pat"]);
  game.settings = { get: () => null };
  game.users = [];
});

test("a die rolled by itself comes back once, and only an ordinary single die", async () => {
  const pat = { id: "pat", name: "Pat", isGM: false, owns: ["Actor.roller"] };
  game.user = pat;
  game.settings = { get: () => true };
  const { roller, periods } = spendFixture({ spenderOwned: "same" });
  const card = funding => ({
    id: "die1",
    uuid: "ChatMessage.die1",
    isAuthor: true,
    flavor: "Spend action die",
    flags: {
      spycraft2: { actorUuid: roller.uuid, checkKind: "actionDie", storySceneId: "sc1", rollSession: "s1", funding }
    },
    async update(patch) {
      if ("flags.spycraft2.voided" in patch) this.flags.spycraft2.voided = patch["flags.spycraft2.voided"];
      if ("flavor" in patch) this.flavor = patch.flavor;
    }
  });
  const message = card({ bonusPoolId: "", die: 6, count: 1 });
  /** The character's note that a card's die has come back (kept only until the card is marked). */
  const noted = (actor, id) => actor.flags.spycraft2.actionDieReturns?.[id] ?? undefined;
  game.messages = [message];
  roller.system.actionDice.value = 1;
  assert.equal(actionDieVoidRefusal(message, pat), null);
  assert.match(
    actionDieVoidRefusal(card({ bonusPoolId: "grant", die: 6, count: 1 }), pat),
    /bonus grant or with a surcharge/
  );
  assert.match(actionDieVoidRefusal(card({ die: 6, count: 1, surcharge: 1 }), pat), /bonus grant or with a surcharge/);
  assert.match(actionDieVoidRefusal(message, { id: "robin", owns: [] }), /Only the player who spent this die/);
  periods.scene = "sc2";
  assert.match(actionDieVoidRefusal(message, pat), /story scene has moved on/);
  // The GC is not held to the scene or the session.
  assert.equal(actionDieVoidRefusal(message, { id: "gc", isGM: true }), null);
  periods.scene = "sc1";

  await undoOwnActionDie(message);
  // The die and the note that this card's die is back reach the character in one change, before the card is marked;
  // the note comes off once the card says undone.
  const returned = roller.updates.find(patch => "flags.spycraft2.actionDieReturns.die1" in patch);
  assert.equal(returned["system.actionDice.value"], 2);
  assert.equal(typeof returned["flags.spycraft2.actionDieReturns.die1"], "number");
  assert.equal(noted(roller, "die1"), undefined);
  assert.equal(message.flags.spycraft2.voided.userId, "pat");
  assert.match(message.flavor, /undone, die returned$/);
  const logged = Object.values(roller.flags.spycraft2.exceptionLog ?? {});
  assert.deepEqual([logged.at(-1).category, logged.at(-1).role], ["dice", "Owner"]);
  await assert.rejects(undoOwnActionDie(message), /already undone/);

  // A write to the character that fails leaves the card as it was, so the die can still be taken back.
  const second = card({ bonusPoolId: "", die: 6, count: 1 });
  const update = roller.update;
  roller.update = async () => {
    throw new Error("offline");
  };
  await assert.rejects(voidActionDieRoll(second), /offline/);
  assert.equal(second.flags.spycraft2.voided, undefined);
  assert.equal(second.flavor, "Spend action die");
  roller.update = update;

  // A write that was saved but reported as failed has returned the die: the card stays undone, with no second refund.
  const saved = card({ bonusPoolId: "", die: 6, count: 1 });
  saved.id = "die2";
  const held = roller.system.actionDice.value;
  roller.update = async function (patch) {
    await update.call(this, patch);
    if ("system.actionDice.value" in patch) throw new Error("timed out");
  };
  await voidActionDieRoll(saved);
  roller.update = update;
  assert.equal(roller.system.actionDice.value, held + 1);
  assert.ok(saved.flags.spycraft2.voided);
  await assert.rejects(voidActionDieRoll(saved), /already undone/);
  assert.equal(roller.system.actionDice.value, held + 1);

  // The same for the card: a mark that was saved but reported as failed still returns its die, once.
  const marked = card({ bonusPoolId: "", die: 6, count: 1 });
  marked.id = "die5";
  const write = marked.update;
  marked.update = async function (patch) {
    await write.call(this, patch);
    throw new Error("timed out");
  };
  const owed = roller.system.actionDice.value;
  await voidActionDieRoll(marked);
  assert.equal(roller.system.actionDice.value, owed + 1);
  assert.ok(marked.flags.spycraft2.voided);
  // An undo cut short after the die came back and before the card was marked (#616): the card can still be undone,
  // and undoing it again marks the card without returning a second die.
  const unmarked = card({ bonusPoolId: "", die: 6, count: 1 });
  unmarked.id = "die6";
  const marking = unmarked.update;
  unmarked.update = async () => {
    throw new Error("offline");
  };
  await assert.rejects(voidActionDieRoll(unmarked), /offline/);
  assert.equal(roller.system.actionDice.value, owed + 2, "the die is back");
  assert.equal(unmarked.flags.spycraft2.voided, undefined);
  assert.equal(typeof noted(roller, "die6"), "number", "and the character knows it");
  unmarked.update = marking;
  await voidActionDieRoll(unmarked);
  assert.equal(roller.system.actionDice.value, owed + 2, "no second die");
  assert.ok(unmarked.flags.spycraft2.voided);
  assert.equal(noted(roller, "die6"), undefined);
  await assert.rejects(voidActionDieRoll(unmarked), /already undone/);

  // Two of the agent's dice undone at once each return: the second reads the balance the first left.
  const [third, fourth] = [card({ bonusPoolId: "", die: 6, count: 1 }), card({ bonusPoolId: "", die: 6, count: 1 })];
  third.id = "die3";
  fourth.id = "die4";
  const slow = roller.update;
  roller.update = async function (patch) {
    await new Promise(resolve => setTimeout(resolve, 5));
    return slow.call(this, patch);
  };
  const start = roller.system.actionDice.value;
  await Promise.all([voidActionDieRoll(third), voidActionDieRoll(fourth)]);
  roller.update = slow;
  assert.equal(roller.system.actionDice.value, start + 2);
  assert.ok(third.flags.spycraft2.voided && fourth.flags.spycraft2.voided);

  // Someone else's card for this player's agent waits for the GC, and is refused with none connected.
  const theirs = card({ bonusPoolId: "", die: 6, count: 1 });
  theirs.isAuthor = false;
  game.users = { activeGM: null };
  await assert.rejects(undoOwnActionDie(theirs), new RegExp(waitsForGC()));
  assert.equal(theirs.flags.spycraft2.voided, undefined);
  game.settings = { get: () => null };
  game.users = [];
});
