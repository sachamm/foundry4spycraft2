/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { skillGearDefault, skillGearPlan, usableSkillGearKit } from "../module/rules/skill-gear.mjs";
import { standUpPlan } from "../module/rules/combat-movement.mjs";
import { RULE_REFERENCES } from "../module/data/rule-references.mjs";

const kit = (id, kitType, kitGrade, extra = {}) => ({
  id,
  name: `${kitType} ${kitGrade}`,
  type: "gear",
  system: {
    kitType,
    kitGrade,
    kitNonPortable: false,
    kitLocation: "",
    carried: true,
    destroyed: false,
    reserve: false,
    quantity: 1,
    ...extra
  }
});

test("W1.8a 7-row Skill Gear decision table covers carried kits, multi-tag, unanswered, scene memory, missing ordinary/Gear Only, and non-portable kits", () => {
  const single = { tags: "Gear (Mechanics Kit)" };
  const multi = { tags: "Gear (Mechanics Kit), Gear (Electronics Kit)" };
  const gearOnly = { tags: "Gear Only (Surgery Kit)" };

  // Destroyed, reserve, uncarried portable, zero-quantity, or bad-grade kits never match.
  assert.equal(usableSkillGearKit(kit("d", "Mechanics Kit", 3, { destroyed: true })), false);
  assert.equal(usableSkillGearKit(kit("r", "Mechanics Kit", 3, { reserve: true })), false);
  assert.equal(usableSkillGearKit(kit("u", "Mechanics Kit", 3, { carried: false })), false);
  assert.equal(usableSkillGearKit(kit("z", "Mechanics Kit", 3, { quantity: 0 })), false);
  assert.equal(usableSkillGearKit(kit("b", "Mechanics Kit", 0)), false);

  // Row 1: 1 gear tag + usable carried kits -> picks highest usable grade and rolls immediately on Shift-click.
  const row1 = skillGearDefault(single, [
    kit("k1", "Mechanics Kit", 1),
    kit("k3-broken", "Mechanics Kit", 3, { destroyed: true }),
    kit("k2", "Mechanics Kit", 2)
  ]);
  assert.equal(row1.gearStatus, "available");
  assert.equal(row1.gearItemId, "k2");
  assert.equal(row1.quickCanRoll, true);

  // Row 2: Multiple gear tags -> opens dialog unless EVERY tag is matched.
  const row2Partial = skillGearDefault(multi, [kit("k1", "Mechanics Kit", 1)]);
  assert.equal(row2Partial.quickCanRoll, false);
  assert.equal(row2Partial.gearStatus, "unknown");
  assert.equal(row2Partial.requirements.length, 2);
  const row2Full = skillGearDefault(multi, [kit("k1", "Mechanics Kit", 1), kit("k2", "Electronics Kit", 2)]);
  assert.equal(row2Full.quickCanRoll, true);
  assert.equal(row2Full.gearStatus, "available");

  // Row 3: No match, unanswered -> defaults to "unknown" and opens dialog.
  const row3 = skillGearDefault(single, []);
  assert.equal(row3.gearStatus, "unknown");
  assert.equal(row3.quickCanRoll, false);

  // Row 4: Answered earlier this scene -> prefilled with fromThisScene and rolls on Shift-click.
  const row4 = skillGearDefault(single, [], { rememberedStatus: "available", rememberedSceneMatch: true });
  assert.equal(row4.gearStatus, "available");
  assert.equal(row4.fromThisScene, true);
  assert.equal(row4.quickCanRoll, true);

  // Row 5: Missing ordinary Gear -> -4 gear penalty and rolls on Shift-click.
  const row5 = skillGearDefault(single, [], { rememberedStatus: "missing", rememberedSceneMatch: true });
  assert.equal(row5.gearStatus, "missing");
  assert.equal(row5.autoFail, false);
  assert.equal(row5.quickCanRoll, true);
  const plan5 = skillGearPlan(single, { gearStatus: "missing", fromThisScene: true });
  assert.equal(plan5.bonuses[0].value, -4);
  assert.match(plan5.notes[0], /from this scene/i);

  // Row 6: Missing Gear Only -> autoFail true on both plan and scene default (posts automatic-failure card).
  const row6 = skillGearDefault(gearOnly, [], { rememberedStatus: "missing", rememberedSceneMatch: true });
  assert.equal(row6.autoFail, true);
  assert.equal(row6.quickCanRoll, true);
  assert.equal(skillGearPlan(gearOnly, { gearStatus: "missing" }).autoFail, true);

  // Row 7: Non-portable kit -> requires location confirmation in dialog.
  const row7 = skillGearDefault(single, [
    kit("np", "Mechanics Kit", 3, { kitNonPortable: true, kitLocation: "Garage", carried: false })
  ]);
  assert.equal(row7.requiresLocationPrompt, true);
  assert.equal(row7.quickCanRoll, false);
  assert.equal(row7.gearItemId, "np");

  // Row 7 (multi-tag): when tag 1 is portable and tag 2 is non-portable, gearItem selects the non-portable kit
  // so skillGearPlan enforces location confirmation.
  const portableMech = kit("p1", "Mechanics Kit", 2);
  const nonPortableElec = kit("np2", "Electronics Kit", 3, {
    kitNonPortable: true,
    kitLocation: "Lab Bench",
    carried: false
  });
  const row7Multi = skillGearDefault(multi, [portableMech, nonPortableElec]);
  assert.equal(row7Multi.requiresLocationPrompt, true);
  assert.equal(row7Multi.quickCanRoll, false);
  assert.equal(row7Multi.gearItemId, "np2");
  assert.equal(row7Multi.gearItem, nonPortableElec);
  const plan7Blocked = skillGearPlan(multi, {
    gearStatus: "available",
    gearItem: row7Multi.gearItem,
    kitAtLocation: false
  });
  assert.match(plan7Blocked.blockedReason, /location/i);

  // Decision A: skill-options.hbs defaults gearStatus to unknown unless gearStatusDefault explicitly selects another state.
  const hbs = readFileSync(new URL("../templates/rolls/skill-options.hbs", import.meta.url), "utf8");
  assert.match(hbs, /<option value="unknown"[^<]*selected/);
  assert.doesNotMatch(hbs, /<option value="available" selected>/);
});

test("W1.8b unified standUpPlan covers crouched, prone and sprawled for agents and NPCs with Rolling Basics exemption", () => {
  for (const posture of ["crouched", "prone", "sprawled"]) {
    const agent = { type: "agent", statuses: new Set([posture]), system: { activeFeatNames: [] }, items: [] };
    const plan = standUpPlan(agent);
    assert.equal(plan.canStandUp, true, posture);
    assert.deepEqual(plan.fromPostures, [posture]);
    assert.equal(plan.actionCost, "half");
    assert.equal(plan.appliesFlatFooted, true);

    const npc = { type: "npc", statuses: new Set([posture]), system: {}, items: [] };
    const npcPlan = standUpPlan(npc);
    assert.equal(npcPlan.canStandUp, true, `npc ${posture}`);
    assert.equal(npcPlan.actionCost, "half");
    assert.equal(npcPlan.appliesFlatFooted, true);
  }
  const withFeat = {
    type: "agent",
    statuses: new Set(["prone", "sprawled"]),
    system: { activeFeatNames: ["Rolling Basics"] },
    items: []
  };
  const freePlan = standUpPlan(withFeat);
  assert.equal(freePlan.canStandUp, true);
  assert.deepEqual(freePlan.fromPostures, ["prone", "sprawled"]);
  assert.equal(freePlan.actionCost, "free");
  assert.equal(freePlan.appliesFlatFooted, false);
  assert.equal(freePlan.featExemption, "Rolling Basics");
  assert.equal(standUpPlan({ type: "agent", statuses: new Set(), system: {}, items: [] }).canStandUp, false);
});

test("W1.8c Full action labels and corrected printed page citations", () => {
  const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  assert.equal(en.SPYCRAFT.ActionTime.full, "Full");
  assert.match(en.SPYCRAFT.Console.ReadyHint, /p\.359/);
  assert.deepEqual(RULE_REFERENCES.combat.Ready, [359]);
  assert.deepEqual(RULE_REFERENCES.combat.Burst, [355]);
  assert.deepEqual(RULE_REFERENCES.combat.Autofire, [354]);
  assert.deepEqual(RULE_REFERENCES.combat.Aim, [354]);
  assert.deepEqual(RULE_REFERENCES.combat.Strafe, [360, 361]);
});

test("W1.8 pre-review fixes: Stand Up flat-footed survives same-turn action spend and remembered gear requires matching scene", async () => {
  const { markActionSpent } = await import("../module/apps/gc/combat.mjs");
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const world = installFoundry({ user: { id: "gm", isGM: true } });
  try {
    const statuses = new Set(["flat-footed"]);
    const effects = [
      {
        id: "ef-ff",
        active: true,
        statuses: new Set(["flat-footed"]),
        changes: [],
        toObject: () => ({ _id: "ef-ff", statuses: ["flat-footed"], changes: [] })
      }
    ];
    const flags = {
      spycraft2: {
        flatFootedSource: { source: "standUp", combatId: "c1", round: 1, turn: 0 }
      }
    };
    const actor = {
      uuid: "Actor.a1",
      name: "Agent",
      hasPlayerOwner: true,
      statuses,
      effects: Object.assign(effects, { has: id => effects.some(e => e.id === id) }),
      flags,
      deleteEmbeddedDocuments: async (_type, ids) => {
        for (const id of ids) {
          const idx = effects.findIndex(e => e.id === id);
          if (idx >= 0) {
            for (const s of effects[idx].statuses) statuses.delete(s);
            effects.splice(idx, 1);
          }
        }
      },
      update: async patch => {
        if ("flags.spycraft2.flatFootedSource" in patch) {
          flags.spycraft2.flatFootedSource = patch["flags.spycraft2.flatFootedSource"];
        }
      }
    };
    const combatant = {
      id: "cmb1",
      actor,
      isOwner: true,
      flags: { spycraft2: { actions: { round: 1, used: 1, sources: ["Stand up"] } } },
      update: async patch => {
        if (patch["flags.spycraft2.actions"]) combatant.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
      }
    };
    const combat = {
      id: "c1",
      started: true,
      round: 1,
      turn: 0,
      combatant,
      combatants: [combatant],
      flags: {}
    };
    combatant.parent = combat;
    actor.participatingCombat = combat;

    // Taking a second half action on the SAME turn after Stand Up must NOT strip Stand Up's flat-footed.
    await markActionSpent(actor, "half", { label: "Attack" });
    assert.equal(statuses.has("flat-footed"), true);

    // On a later round, taking an action clears flat-footed normally.
    combat.round = 2;
    combatant.flags.spycraft2.actions = { round: 2, used: 0, sources: [] };
    await markActionSpent(actor, "half", { label: "Attack" });
    assert.equal(statuses.has("flat-footed"), false);

    // Triggered readied action off-turn must NOT strip existing flat-footed.
    statuses.add("flat-footed");
    combat.turn = 1;
    combat.combatant = { id: "other", actor: { uuid: "Actor.other" } };
    combatant.flags.spycraft2.readiedTriggered = { round: 2, turn: 1, used: false };
    await markActionSpent(actor, "half", { label: "Readied" });
    assert.equal(statuses.has("flat-footed"), true);
  } finally {
    world.restore();
  }

  // Remembered gear from another scene must NOT match row 4.
  const check = { tags: "Gear (Tool Kit)" };
  const stale = skillGearDefault(check, [], { rememberedStatus: "available", rememberedSceneMatch: false });
  assert.equal(stale.gearStatus, "unknown");
  assert.equal(stale.fromThisScene, false);
  assert.equal(stale.quickCanRoll, false);
});

test("W1.8a row 6: Shift-click on Gear Only with same-scene missing posts an automatic-failure card without opening a dialog", async () => {
  const prev = {
    Actor: globalThis.Actor,
    CONFIG: globalThis.CONFIG,
    game: globalThis.game,
    foundry: globalThis.foundry,
    ChatMessage: globalThis.ChatMessage,
    document: globalThis.document,
    ui: globalThis.ui
  };
  const posted = [];
  let dialogOpened = 0;
  try {
    const cfg = (await import("../module/config.mjs")).SPYCRAFT;
    const firstAid = cfg.skills.medicine.checks.find(c => c.tags.includes("Gear Only (First Aid Kit)"));
    globalThis.CONFIG = { SPYCRAFT: cfg };
    globalThis.foundry = { utils: { escapeHTML } };
    globalThis.document = { body: {} };
    globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
    globalThis.ChatMessage = {
      getSpeaker: () => ({}),
      create: async data => {
        posted.push(data);
        return data;
      }
    };
    globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: s => s } };
    globalThis.Actor = class {
      constructor() {
        this.id = "a-row6";
        this.uuid = "Actor.row6";
        this.name = "Agent Row 6";
        this.type = "agent";
        this.isOwner = true;
        this.items = [];
        this.system = {
          usagePeriods: { scene: "scene-6" },
          activeFeatNames: [],
          actionDice: { value: 0 },
          skillTotals: {
            medicine: {
              name: "Medicine",
              ability: "wis",
              ranks: 4,
              cap: 60,
              threat: 20,
              totals: [
                { ability: "int", total: 8 },
                { ability: "wis", total: 8 }
              ],
              bonusEntries: []
            }
          }
        };
      }
    };
    const { SpycraftActor } = await import("../module/documents/actor.mjs");
    const { registerActorPrompts } = await import("../module/documents/actor/prompts.mjs");
    const { choiceKey, rememberChoices } = await import("../module/apps/remembered-choices.mjs");
    await import("../module/apps/actor-workflows.mjs");
    registerActorPrompts({
      "skill-rolls.rollSkill": async () => {
        dialogOpened++;
        return null;
      }
    });
    const actor = new SpycraftActor();
    rememberChoices(choiceKey("skill", actor, "medicine"), {
      check: firstAid.id,
      ability: "int",
      gearStatus: "missing",
      gearScene: "scene-6"
    });
    const result = await actor.rollSkill("medicine", "int", { quick: true });
    assert.equal(dialogOpened, 0);
    assert.equal(posted.length, 1);
    assert.equal(result.flags.spycraft2.autoFail, true);
    assert.equal(result.flags.spycraft2.skillGear.status, "missing");

    // Cross-check remembered gear isolation: memory for one check must NOT reuse gearStatus on a different check.
    const otherMedCheck = cfg.skills.medicine.checks.find(c => c.id !== firstAid.id && /Gear/.test(c.tags ?? ""));
    if (otherMedCheck) {
      rememberChoices(choiceKey("skill", actor, "medicine"), {
        check: otherMedCheck.id,
        ability: "wis",
        gearStatus: "available",
        gearScene: "scene-6",
        gearCheck: firstAid.id
      });
      await actor.rollSkill("medicine", "wis", { quick: true });
      assert.equal(dialogOpened, 1, "mismatched gearCheck must open dialog instead of reusing prior check gearStatus");
    }
  } finally {
    Object.assign(globalThis, prev);
  }
});

test("W1.8b dashboard Stand Up split, postureReason Rolling Basics scoping, and shared standUp() execution", async () => {
  const dashboard = readFileSync(new URL("../templates/actor/play/dashboard.hbs", import.meta.url), "utf8");
  assert.match(dashboard, /data-condition="standUp"/);
  assert.match(dashboard, /data-condition="prone"/);

  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const prevConfig = globalThis.CONFIG;
  const world = installFoundry({ user: { id: "p1", isGM: false } });
  try {
    class StubSheet {}
    Object.assign(globalThis.foundry.applications.api, {
      ApplicationV2: StubSheet,
      HandlebarsApplicationMixin: Base => Base
    });
    globalThis.foundry.applications.sheets = { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet };
    globalThis.foundry.applications.ux = { TextEditor: { implementation: { enrichHTML: async text => text } } };
    globalThis.CONFIG = {
      ...(globalThis.CONFIG ?? {}),
      statusEffects: [
        { id: "flat-footed", name: "Flat-footed" },
        { id: "crouched", name: "Crouched" },
        { id: "prone", name: "Prone" },
        { id: "sprawled", name: "Sprawled" }
      ]
    };
    const { postureReason } = await import("../module/sheets/actor-sheet.mjs");
    const { standUp } = await import("../module/apps/combat-actions.mjs");
    const combatant = {
      id: "cmb-p1",
      actor: null,
      isOwner: true,
      flags: { spycraft2: { actions: { round: 1, used: 2, sources: ["Move", "Attack"] } } },
      update: async patch => {
        if (patch["flags.spycraft2.actions"]) combatant.flags.spycraft2.actions = patch["flags.spycraft2.actions"];
      }
    };
    const combat = {
      id: "c-posture",
      started: true,
      round: 1,
      turn: 0,
      combatant,
      combatants: [combatant],
      flags: {}
    };
    combatant.parent = combat;

    const statuses = new Set(["crouched"]);
    const effects = [];
    const flags = { spycraft2: {} };
    const posted = [];
    globalThis.ChatMessage = {
      getSpeaker: () => ({}),
      create: async data => {
        posted.push(data);
        return data;
      }
    };
    const actor = {
      id: "a-posture",
      uuid: "Actor.posture",
      name: "Agent Posture",
      type: "agent",
      isOwner: true,
      statuses,
      effects: Object.assign(effects, { has: id => effects.some(e => e.id === id) }),
      flags,
      items: [],
      system: { activeFeatNames: ["Rolling Basics"] },
      participatingCombat: combat,
      createEmbeddedDocuments: async (_type, docs) => {
        const created = [];
        for (const d of docs) {
          const id = `ef-${effects.length + 1}`;
          const st = new Set(d.statuses ?? []);
          for (const s of st) statuses.add(s);
          const ef = { id, active: true, statuses: st, changes: [], toObject: () => ({ _id: id, ...d }) };
          effects.push(ef);
          created.push(ef);
        }
        return created;
      },
      deleteEmbeddedDocuments: async (_type, ids) => {
        for (const id of ids) {
          const idx = effects.findIndex(e => e.id === id);
          if (idx >= 0) {
            for (const s of effects[idx].statuses) statuses.delete(s);
            effects.splice(idx, 1);
          }
        }
      },
      setReviewedCondition: async (condition, { active }) => {
        if (active) statuses.add(condition);
        else statuses.delete(condition);
        return true;
      },
      update: async patch => {
        if ("flags.spycraft2.flatFootedSource" in patch)
          flags.spycraft2.flatFootedSource = patch["flags.spycraft2.flatFootedSource"];
      }
    };
    combatant.actor = actor;

    // Crouched + Rolling Basics + 0 half actions left: Stand Up is allowed (free), Drop Prone is refused (half)!
    assert.equal(postureReason(actor, { standingUp: true }), "");
    assert.notEqual(postureReason(actor, { standingUp: false }), "");

    // Off-turn: even with Rolling Basics, Stand Up is refused for a player.
    combat.combatant = { id: "other", actor: { uuid: "Actor.other" } };
    assert.notEqual(postureReason(actor, { standingUp: true }), "");
    combat.combatant = combatant;

    // Execute standUp() with Rolling Basics from crouched: clears crouched, no flat-footed, 0 actions spent.
    const freeRes = await standUp(actor);
    assert.equal(statuses.has("crouched"), false);
    assert.equal(statuses.has("flat-footed"), false);
    assert.equal(freeRes.actionSpent, null);
    assert.equal(posted.length, 1);

    // Without Rolling Basics from sprawled: clears sprawled, applies flat-footed, spends 1 half action.
    actor.system.activeFeatNames = [];
    statuses.add("sprawled");
    combatant.flags.spycraft2.actions = { round: 1, used: 0, sources: [] };
    const paidRes = await standUp(actor);
    assert.equal(statuses.has("sprawled"), false);
    assert.equal(statuses.has("flat-footed"), true);
    assert.equal(paidRes.actionSpent, "half");
    assert.equal(combatant.flags.spycraft2.actions.used, 1);
    assert.equal(flags.spycraft2.flatFootedSource?.source, "standUp");
  } finally {
    world.restore();
    globalThis.CONFIG = prevConfig;
  }
});
