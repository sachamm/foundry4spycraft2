import test from "node:test";
import assert from "node:assert/strict";
import { hintSources, hintResponsePlan } from "../module/rules/hints.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const origins = () =>
  [
    ["Retired", "talent"],
    ["Investigator", "specialty"],
    ["Spiritualist", "specialty"],
    ["Stranger", "specialty"]
  ].map(([name, originType]) => ({ name, type: "origin", system: { originType } }));
const state = () => ({
  level: 11,
  classLevels: { snoop: 11 },
  actionDice: { value: 0, max: 5 },
  resourceUses: {},
  xp: 70,
  actionDieAwards: { mission: { count: 2 } }
});
test("all four exact origin sources have independent session limits; wrong types and duplicate copies cannot add uses", () => {
  const items = origins(),
    specs = hintSources({}, items);
  assert.deepEqual(
    specs.map(s => [s.id, s.limit, s.period, s.refusalDice]),
    [
      ["hintRetired", 1, "session", 1],
      ["hintInvestigator", 2, "session", 1],
      ["hintSpiritualist", 1, "session", 1],
      ["hintStranger", 1, "session", 1]
    ]
  );
  assert.equal(hintSources({}, [...items, ...items]).length, 4);
  assert.equal(
    hintSources(
      {},
      items.map(i => ({ ...i, type: "gear" }))
    ).length,
    0
  );
  assert.equal(
    hintSources(
      {},
      items.map(i => ({ ...i, system: { originType: "wrong" } }))
    ).length,
    0
  );
});
test("Intuition grades, starting-die mission limit, class levels and validated inherited legacy grades", () => {
  for (const [level, grade] of [
    [0, 0],
    [1, 0],
    [2, 1],
    [10, 1],
    [11, 2],
    [18, 2],
    [19, 3],
    [20, 3]
  ]) {
    const spec = hintSources({ ...state(), classLevels: { snoop: level } }).find(s => s.id === "hintIntuition");
    if (!grade) assert.equal(spec, undefined);
    else {
      assert.equal(spec.refusalDice, grade);
      assert.equal(spec.limit, 5);
      assert.equal(spec.period, "mission");
      assert.equal(spec.minute, true);
    }
  }
  const inheritedClassChoices = [{ name: "Snoop: Intuition I" }, { name: "Snoop: Intuition I" }];
  assert.equal(hintSources({ ...state(), classLevels: {}, inheritedClassChoices })[0].refusalDice, 1);
  assert.equal(hintSources({ ...state(), classLevels: { snoop: 1 }, inheritedClassChoices })[0].refusalDice, 2);
  assert.equal(hintSources({ ...state(), inheritedClassChoices })[0].refusalDice, 2);
  assert.equal(
    hintSources({ ...state(), classLevels: {}, inheritedClassChoices: [{ name: "Intuition I" }] }).length,
    0
  );
});
test("refusal grants default dice with Bold exactly once; provided hints grant nothing and input declarations are required", () => {
  const s = { ...state(), activeFeatNames: ["Fortune Favors the Bold"] },
    base = { source: "hintIntuition", outcome: "refused", minuteConfirmed: true, careerDie: 12 };
  const p = hintResponsePlan(s, [], base);
  assert.equal(p.units, 4);
  assert.equal(p.die, 6);
  assert.equal(p.value, 4);
  const provided = hintResponsePlan(s, [], { ...base, outcome: "provided", text: " Clue " });
  assert.equal(provided.units, 0);
  assert.equal(provided.value, 0);
  assert.equal(provided.text, "Clue");
  for (const patch of [
    { source: "unknown" },
    { outcome: "other" },
    { minuteConfirmed: false },
    { outcome: "provided", text: "" }
  ])
    assert.throws(() => hintResponsePlan(s, [], { ...base, ...patch }));
  assert.throws(
    () => hintResponsePlan({ ...s, actionDice: { value: Number.MAX_SAFE_INTEGER } }, [], base),
    /safe whole/
  );
});
let periods = { session: "s1", mission: "m1" },
  posts = [],
  failPost = false,
  dialog = null;
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.hints";
    this.type = "agent";
    this.isOwner = true;
    this.items = origins();
    this.flags = {};
    this.system = state();
    this.system.limitedUses = limitedUseAbilities(this.system, this.items, cfg);
  }
  async update(data) {
    if (this.failCredit && data["system.actionDice.value"] > this.system.actionDice.value) throw Error("credit failed");
    for (const [path, value] of Object.entries(data)) {
      const isFlag = path.startsWith("flags.");
      const keys = path.replace(/^(system|flags)\./, "").split(".");
      let target = isFlag ? this.flags : this.system;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = structuredClone(value);
    }
  }
};
globalThis.game = {
  user: { isGM: true },
  settings: {
    get: (_s, key) => {
      if (key === "usagePeriodReview") return {};
      assert.equal(key, "usagePeriods");
      return periods;
    },
    set: () => {
      throw Error("No GC gain permitted");
    }
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: { escapeHTML: s => String(s).replaceAll("<", "&lt;").replaceAll(">", "&gt;") },
  applications: { api: { DialogV2: { input: async opts => dialog?.(opts) } } }
};
globalThis.ui = { notifications: { warn: () => null } };
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async data => {
    if (failPost) throw Error("post failed");
    posts.push(data);
    return data;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const input = { source: "hintIntuition", outcome: "refused", minuteConfirmed: true };
function reset() {
  periods = { session: "s1", mission: "m1" };
  posts = [];
  game.messages = posts;
  failPost = false;
  dialog = null;
  game.user.isGM = true;
}
test("provided/refused hints consume independent source limits without XP, award or GC gain; period resets are source scoped", async () => {
  reset();
  const a = new SpycraftActor();
  await a.recordHintResponse({ ...input, source: "hintRetired" });
  await a.recordHintResponse({ ...input, source: "hintRetired" });
  assert.equal(posts.length, 1);
  assert.equal(a.system.actionDice.value, 1);
  await a.recordHintResponse({ source: "hintInvestigator", outcome: "provided", text: "<clue>" });
  await a.recordHintResponse({ ...input, source: "hintInvestigator" });
  await a.recordHintResponse({ ...input, source: "hintInvestigator" });
  assert.equal(posts.length, 3);
  assert.equal(a.system.actionDice.value, 2);
  assert.match(posts[1].content, /&lt;clue&gt;/);
  assert.equal(a.system.xp, 70);
  assert.equal(a.system.actionDieAwards.mission.count, 2);
  for (let i = 0; i < 6; i++) await a.recordHintResponse(input);
  assert.equal(a.system.resourceUses.hintIntuition.used, 5);
  assert.equal(a.system.actionDice.value, 12);
  periods.session = "s2";
  await a.recordHintResponse(input);
  assert.equal(a.system.actionDice.value, 12);
  await a.recordHintResponse({ ...input, source: "hintRetired" });
  assert.equal(a.system.actionDice.value, 13);
  periods.mission = "m2";
  await a.recordHintResponse(input);
  assert.equal(a.system.actionDice.value, 15);
});
test("failed credit/post refunds the hint use and dice; competing final uses execute once", async () => {
  reset();
  const a = new SpycraftActor();
  failPost = true;
  await assert.rejects(a.recordHintResponse(input), /post failed/);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(a.system.resourceUses.hintIntuition, undefined);
  failPost = false;
  a.failCredit = true;
  await assert.rejects(a.recordHintResponse(input), /credit failed/);
  assert.equal(a.system.resourceUses.hintIntuition, undefined);
  a.failCredit = false;
  await Promise.all([
    a.recordHintResponse({ ...input, source: "hintRetired" }),
    a.recordHintResponse({ ...input, source: "hintRetired" })
  ]);
  assert.equal(posts.length, 1);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(a.system.resourceUses.hintRetired.used, 1);
});
test("GC-only control validates fresh source, minute and text before consuming; cancelled/preselected dialog has no side effects", async () => {
  reset();
  const a = new SpycraftActor();
  game.user.isGM = false;
  await assert.rejects(a.recordHintResponse(input), /GC records/);
  game.user.isGM = true;
  a.isOwner = false;
  await assert.rejects(a.recordHintResponse(input), /GC records/);
  a.isOwner = true;
  for (const patch of [{ minuteConfirmed: false }, { source: "invalid" }, { outcome: "provided", text: "" }])
    await assert.rejects(a.recordHintResponse({ ...input, ...patch }));
  assert.equal(Object.keys(a.system.resourceUses).length, 0);
  dialog = opts => {
    assert.match(opts.content, /value="hintInvestigator" selected/);
    return null;
  };
  assert.equal(await a.recordHintResponse({ source: "hintInvestigator" }), null);
  assert.equal(posts.length, 0);
  a.system.classLevels = {};
  await assert.rejects(a.recordHintResponse(input), /not currently available/);
  assert.equal(Object.keys(a.system.resourceUses).length, 0);
});

test("committed hint credit and receipt errors retain one source use and one refusal grant", async () => {
  for (const boundary of ["credit", "post"]) {
    reset();
    const a = new SpycraftActor(),
      update = a.update.bind(a),
      post = ChatMessage.create;
    try {
      let fired = false;
      a.update = async patch => {
        await update(patch);
        if (boundary === "credit" && patch["flags.spycraft2.hintCredit"] && !fired) {
          fired = true;
          throw Error("credit committed");
        }
      };
      ChatMessage.create = async data => {
        const m = await post(data);
        if (boundary === "post") throw Error("post committed");
        return m;
      };
      await a.recordHintResponse(input);
      assert.equal(a.system.actionDice.value, 2);
      assert.equal(a.system.resourceUses.hintIntuition.used, 1);
      assert.equal(posts.length, 1);
    } finally {
      ChatMessage.create = post;
    }
  }
});
test("hint rollback preserves later dice and recognizes a committed restoration error", async () => {
  reset();
  const a = new SpycraftActor(),
    update = a.update.bind(a),
    post = ChatMessage.create;
  try {
    ChatMessage.create = async () => {
      a.system.actionDice.value += 3;
      throw Error("post rejected");
    };
    a.update = async patch => {
      await update(patch);
      if (Object.keys(patch).includes("flags.spycraft2.-=hintCredit")) throw Error("rollback committed");
    };
    await assert.rejects(a.recordHintResponse(input), /post rejected/);
    assert.equal(a.system.actionDice.value, 3);
    assert.equal(a.system.resourceUses.hintIntuition, undefined);
    assert.equal(a.flags.spycraft2.hintCredit, undefined);
  } finally {
    ChatMessage.create = post;
  }
});
test("uncertain hint rollback retains use and credit for GC review and cannot grant again", async () => {
  reset();
  const a = new SpycraftActor(),
    update = a.update.bind(a);
  failPost = true;
  a.update = async patch => {
    if (Object.keys(patch).includes("flags.spycraft2.-=hintCredit")) throw Error("rollback rejected");
    return update(patch);
  };
  await assert.rejects(a.recordHintResponse(input), /GC review/);
  assert.equal(a.system.actionDice.value, 2);
  assert.equal(a.system.resourceUses.hintIntuition.used, 1);
  assert.equal(a.flags.spycraft2.actionDiceSettlementReview.needsReview, true);
  assert.equal(a.flags.spycraft2.actionDiceSettlementReview.limitedUseSettlement[0].id, "hintIntuition");
  await assert.rejects(a.recordHintResponse(input), /interrupted/);
  assert.equal(a.system.actionDice.value, 2);
  assert.equal(a.system.resourceUses.hintIntuition.used, 1);
});
