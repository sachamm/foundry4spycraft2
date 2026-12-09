// Register every roll contributor first, as the system entry point does.
import "../lib/setup-roll-dialogs.mjs";
import "../../module/apps/roll-contributors.mjs";
import { test, expect } from "@playwright/test";
import { startDirectedCheck, directedBenefitContent } from "../../module/apps/directed-checks.mjs";
import { createAnalysisTaskPlan } from "../../module/rules/analysis-tasks.mjs";
import { taskPressureUseSpec } from "../../module/rules/task-pressure.mjs";
import { readFileSync } from "node:fs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { reviewFireSource } from "../../module/apps/fire-sources.mjs";
import { exposeToFire } from "../../module/apps/hazards.mjs";
import { SPYCRAFT as cfg } from "../../module/config.mjs";
import { ActorProgression } from "../../module/documents/actor/progression.mjs";
import { creationPolicyRecord } from "../../module/rules/creation-policy.mjs";
import { settleGrapple } from "../../module/apps/combat-actions.mjs";
import { reviewTriggeredAttacks } from "../../module/apps/final-attack.mjs";
import { selectCakewalkSkills } from "../../module/apps/cakewalk.mjs";
import { resolveFallingDamage, recordUncontrolledFall } from "../../module/apps/falling-damage.mjs";
import { rollEvidence } from "../../module/rules/outcomes.mjs";
import { finishGearAcquisition } from "../../module/apps/gear-acquisition.mjs";
import { manageCombatPersuasion } from "../../module/apps/gc/combat-persuasion.mjs";
import {
  settleFavoredGearSession,
  reviewFavoredGearSession,
  recordFavoredGearLevelChoices
} from "../../module/apps/favored-gear-session.mjs";
import { npcDamageSave, rollNpcSkill } from "../../module/apps/gc/npc-play.mjs";
import {
  reviewCrossroadsMissionXP,
  reviewCrossroadsSession,
  completeCrossroads
} from "../../module/apps/crossroads-xp.mjs";
import { ActorActionDice } from "../../module/documents/actor/action-dice.mjs";
import { manageSceneDisposition } from "../../module/apps/scene-disposition.mjs";
import { reviewSkillPurchasePolicy } from "../../module/apps/skill-purchase-policy.mjs";
import { boostNpcDefense, recoverNpcDefense } from "../../module/apps/gc/npc-defense.mjs";
import { reviewNpcHitDefense } from "../../module/apps/gc/post-hit-defense.mjs";
import { declareSkillDC, recoverDeclaredDC, reviewDeclaredDCClaim } from "../../module/apps/gc/declared-skill-dc.mjs";
import { reviewLegacyGCRefund } from "../../module/apps/undo.mjs";
import { recoverShare, withdrawShare } from "../../module/documents/actor/shared-feats.mjs";
import { reviewDamageHitDialog, reviewTargetDamageDialog } from "../../module/apps/damage-application.mjs";
import { reviewCountDialog } from "../../module/apps/dueling.mjs";
import {
  beginNpcHitDefense,
  addNpcHitDefenseDie,
  npcHitDefenseOutcome
} from "../../module/rules/gc/post-hit-defense.mjs";
// Capture the actual skill dialog content. Rendering/geometry is exercised by Chromium below.
globalThis.Actor = class {};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { settings: { get: () => false } };
let content = "";
globalThis.foundry = {
  utils: { escapeHTML: value => String(value) },
  applications: {
    api: {
      DialogV2: {
        input: async options => {
          content = options.content;
          return null;
        }
      }
    }
  }
};
const { SpycraftActor } = await import("../../module/documents/actor.mjs");
await import("../../module/apps/actor-prompts/index.mjs");
await import("../../module/apps/actor-actions.mjs");
const actor = new SpycraftActor();
actor.items = [];
actor.system = {
  skillTotals: { electronics: { name: "Electronics", ability: "int", totals: [{ ability: "int", total: 3 }] } }
};
await actor.rollSkill("electronics");
const ordinaryContent = content,
  wheelActor = new SpycraftActor();
wheelActor.items = [];
wheelActor.system = {
  activeFeatNames: ["One Hand on the Wheel"],
  activeFeatSelections: [
    { name: "One Hand on the Wheel", tree: "chase" },
    { name: "Dash", tree: "chase" }
  ],
  resourceUses: {},
  limitedUses: [
    {
      id: "oneHandManeuver",
      name: "One Hand on the Wheel",
      workflow: "freeManeuver",
      period: "scene",
      limit: 2,
      cost: 0
    }
  ],
  skillTotals: { drive: { name: "Drive", ability: "dex", totals: [{ ability: "dex", total: 6 }] } }
};
await wheelActor.rollSkill("drive");
const wheelContent = content;
content = ordinaryContent;

const courseActor = new SpycraftActor();
courseActor.items = [];
courseActor.system = {
  activeFeatNames: ["Professional Driver - Closed Course"],
  skillTotals: { impress: { name: "Impress", ability: "cha", totals: [{ ability: "cha", total: 6 }] } }
};
await courseActor.rollSkill("impress");
const courseContent = content;
content = ordinaryContent;

const forensicActor = new SpycraftActor();
forensicActor.items = [];
forensicActor.system = {
  activeFeatNames: ["Forensic Genius"],
  skillTotals: { analysis: { name: "Analysis", ability: "int", totals: [{ ability: "int", total: 6 }] } }
};
await forensicActor.rollSkill("analysis");
const forensicContent = content;
content = ordinaryContent;

game.user = { isGM: true };
const taskActor = new SpycraftActor();
taskActor.type = "agent";
taskActor.isOwner = true;
taskActor.uuid = "Actor.layout";
taskActor.flags = {};
taskActor.system = { analysisTasks: {}, activeFeatNames: ["Forensic Genius"] };
await taskActor.manageAnalysisTasks();
const taskContent = content;
content = ordinaryContent;

const pressureTask = createAnalysisTaskPlan(
  { activeFeatNames: ["Forensic Genius"] },
  { id: "task_layout", title: "Pressure examination", baseChallenges: 6, pressuredConfirmed: true }
);
const pressureActor = new SpycraftActor();
pressureActor.items = [];
pressureActor.system = {
  activeFeatNames: ["Forensic Genius"],
  analysisTasks: { task_layout: pressureTask },
  resourceUses: {},
  limitedUses: [taskPressureUseSpec(pressureTask)],
  skillTotals: {
    resolve: {
      name: "Resolve",
      ability: "con",
      totals: [
        { ability: "con", total: 6 },
        { ability: "wis", total: 5 }
      ]
    }
  }
};
await pressureActor.rollSkill("resolve");
const pressureContent = content;
content = ordinaryContent;

const recoveryActor = new SpycraftActor();
recoveryActor.type = "agent";
recoveryActor.isOwner = true;
recoveryActor.uuid = "Actor.recoveryLayout";
recoveryActor.system = { analysisTasks: { task_layout: pressureTask }, activeFeatNames: ["Forensic Genius"] };
recoveryActor.flags = {
  spycraft2: {
    analysisTaskReview: {
      version: 1,
      actorUuid: recoveryActor.uuid,
      transaction: {
        kind: "pressurePreparation",
        before: pressureTask,
        after: pressureTask,
        hasRolled: true,
        settled: { taskPressurePreparation: { raw: 4 } }
      }
    }
  }
};
await recoveryActor.manageAnalysisTasks();
const recoveryContent = content;
content = ordinaryContent;

const css = readFileSync(new URL("../../styles/spycraft2.css", import.meta.url), "utf8");
test("directed teaching and the observer's Brain Trust choice remain readable and keyboard reachable", async ({
  page
}) => {
  const prior = content,
    oldGame = globalThis.game,
    oldResolver = globalThis.fromUuid,
    oldRandomId = globalThis.foundry.utils.randomID;
  try {
    const actor = {
      uuid: "Actor.tutor",
      type: "agent",
      isOwner: true,
      system: { skillTotals: { analysis: { ranks: 8 } } }
    };
    globalThis.game = { user: { isGM: true } };
    globalThis.foundry.utils.randomID = () => "layout-lesson";
    globalThis.fromUuid = async () => actor;
    {
      await startDirectedCheck({ tutorUuid: actor.uuid });
      await render(page, 720);
      await page.getByRole("combobox", { name: "Teaching check", exact: true }).selectOption("analysis:authenticate");
      await page.getByLabel("Exact task being taught", { exact: true }).fill("Authenticate this document format");
      await page.getByLabel("Teaching takes ten times the ordinary check time", { exact: true }).check();
      await expect(page.getByText(/GC rolls in secret/)).toBeVisible();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const button = await page.locator("#confirm").boundingBox();
      expect(button.y + button.height).toBeLessThanOrEqual(720);
    }
    const grant = {
      version: 1,
      id: "lesson",
      kind: "replacement",
      value: 13,
      skillKey: "analysis",
      task: "Authenticate this document format",
      completedAt: 0,
      expiresAt: 480,
      scene: "a",
      sceneSequence: 1,
      expiresAtSceneSequence: 2,
      usedBy: null
    };
    const html = directedBenefitContent(
      {
        flags: { spycraft2: { directedBenefits: { lesson: grant } } },
        system: { worldTime: 10, usagePeriods: { scene: "a", sceneSequence: 1 } }
      },
      "analysis"
    );
    await render(page, 720, html);
    await page.getByRole("combobox", { name: "Teaching result", exact: true }).selectOption("lesson");
    await page.getByLabel("Use the tutor’s skill bonus (Brain Trust)", { exact: true }).check();
    await page.getByLabel("This is the identical task, check and focus that was taught", { exact: true }).check();
    await expect(page.getByText("Leave clear for the ordinary +2 synergy.", { exact: true })).toBeVisible();
  } finally {
    content = prior;
    globalThis.game = oldGame;
    globalThis.fromUuid = oldResolver;
    if (oldRandomId) globalThis.foundry.utils.randomID = oldRandomId;
    else delete globalThis.foundry.utils.randomID;
  }
});
test("the advancement review separates original history from a GC grant and remains usable at 720px", async ({
  page
}) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { isGM: true }, settings: { get: () => ({ mission: "review-mission" }) } };
    const C = ActorProgression(class {});
    const a = Object.assign(new C(), {
      type: "agent",
      uuid: "Actor.advancement-layout",
      isOwner: true,
      flags: {},
      system: { progression: Array(5).fill({}) }
    });
    await a.reviewAdvancement();
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole("combobox", { name: "Review type", exact: true }).selectOption("grant");
    await page.getByLabel("Approved career level ceiling", { exact: true }).fill("7");
    await page.getByLabel("Source or ruling note", { exact: true }).fill("GC-approved starting level");
    await page.locator('[name="confirmed"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});
test("extra-attack claim recovery shows readable choices and keeps its confirm button reachable at 720px", async ({
  page
}) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { isGM: true } };
    await reviewTriggeredAttacks({
      isOwner: true,
      flags: {
        spycraft2: {
          triggeredAttacks: {
            claim: { source: "cleaveBasics", round: 3, state: "reserved" }
          }
        }
      }
    });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.getByRole("combobox", { name: "Extra attack", exact: true })).toContainText(
      "Cleave — round 3 (Needs review)"
    );
    await page.getByRole("combobox", { name: "Resolution", exact: true }).selectOption("unused");
    await page.getByLabel("Review note", { exact: true }).fill("No attack rolled; checked with the player");
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});
for (const stage of ["boost", "rolling", "reserved", "postHit"])
  test(`NPC Defense ${stage} controls remain reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = globalThis.game;
    try {
      const actor = {
        uuid: "Actor.npc-defense-layout",
        name: "NPC Defense",
        type: "npc",
        isOwner: true,
        system: { defenseBoost: null }
      };
      globalThis.game = {
        user: { id: "gc", isGM: true },
        combats: [{ id: "combat", name: "Combat", started: true, round: 1, combatants: [{ actor }] }]
      };
      if (stage === "boost") await boostNpcDefense(actor);
      else
        await recoverNpcDefense(
          actor,
          {
            flags: {
              spycraft2: {
                gcDefenseDelivery: {
                  state: stage === "postHit" ? "rolling" : stage,
                  kind: stage === "postHit" ? "postHit" : undefined,
                  actorUuid: actor.uuid,
                  rolls: [4]
                }
              }
            }
          },
          {},
          stage === "postHit" ? { kind: "postHit" } : {}
        );
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (stage === "boost") {
        await page.getByRole("combobox", { name: "Combat", exact: true }).selectOption("combat");
        await page.locator('[name="atStartOfRound"]').check();
      } else {
        if (["rolling", "postHit"].includes(stage))
          await page.getByLabel("Die results (comma separated)", { exact: true }).fill("4, 2");
        await page.getByLabel("GC review note", { exact: true }).fill("Source reviewed");
        await page.locator('[name="confirmed"]').check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

for (const stage of ["review", "undo"])
  test(`shared-feat ${stage} controls remain reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = globalThis.game,
      oldFromUuid = globalThis.fromUuid;
    try {
      const uuid = "Actor.shared-source",
        claim = {
          version: 1,
          id: "grant",
          ability: "professor",
          sourceActorUuid: uuid,
          epoch: "session",
          state: "needsReview",
          featIds: ["feat"],
          recipients: ["Actor.shared-target"],
          delivered: [],
          grants: [
            {
              name: "Scholar",
              type: "feat",
              system: {
                featKind: "temporary",
                granted: true,
                temporaryGrant: {
                  grantId: "grant",
                  sourceActorUuid: uuid,
                  sourceFeatId: "feat",
                  epoch: "session",
                  ability: "professor"
                }
              }
            }
          ]
        },
        actor = {
          uuid,
          isOwner: true,
          usagePeriods: { session: "session" },
          system: { temporaryShares: { professor: claim } }
        };
      globalThis.game = { user: { id: "gc", isGM: true } };
      globalThis.fromUuid = async () => ({ uuid: "Actor.shared-target", type: "agent", isOwner: true });
      const ask = options => foundry.applications.api.DialogV2.input(options);
      if (stage === "review") await recoverShare(actor, "professor", {}, ask);
      else await withdrawShare(actor, "professor", {}, ask);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (stage === "review") {
        await page.getByRole("combobox", { name: "Recovery", exact: true }).selectOption("finish");
        await page.getByLabel("GC review note", { exact: true }).fill("Recipient grants reviewed");
      }
      if (stage === "review") await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
      else await page.locator('[name="confirmed"]').check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
      globalThis.fromUuid = oldFromUuid;
    }
  });

test("legacy GC refund review keeps its session choice and final control reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => ({ session: "session" }) } };
    await reviewLegacyGCRefund({ flags: { spycraft2: { undo: { done: true, gcDice: 2 } } } });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole("combobox", { name: "Original payment", exact: true }).selectOption("current");
    await page.getByLabel("GC review note", { exact: true }).fill("Original payment and session checked");
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

for (const stage of ["declare", "recover", "claim"])
  test(`declared DC ${stage} controls remain reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = globalThis.game;
    try {
      const actor = {
          uuid: "Actor.dc-layout",
          name: "Declared DC character",
          type: "agent",
          isOwner: true,
          flags: { spycraft2: { declaredDCs: { dc: { state: "needsReview", claimId: "claim" } } } }
        },
        source = {
          uuid: "ChatMessage.dc",
          flags: { spycraft2: { declaredDC: { id: "dc", actorUuid: actor.uuid, state: "rolling", dice: [[12, 4]] } } }
        };
      globalThis.game = { user: { id: "gc", isGM: true }, actors: [actor], settings: { get: () => false } };
      if (stage === "declare") await declareSkillDC();
      if (stage === "recover") await recoverDeclaredDC(actor, source);
      if (stage === "claim") await reviewDeclaredDCClaim(actor, source);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (stage === "declare") {
        await page.getByRole("combobox", { name: "Character", exact: true }).selectOption(actor.uuid);
        await page.getByLabel("Source DC before campaign modifiers", { exact: true }).fill("20");
      } else {
        await page.getByLabel("GC review note", { exact: true }).fill("Native result reviewed");
        await page.locator('[name="confirmed"]').check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

for (const stage of ["hit", "miss", "finalizing"])
  test(`post-hit NPC Defense ${stage} decision remains reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = globalThis.game,
      oldFromUuid = globalThis.fromUuid;
    try {
      const npc = { uuid: "Actor.npc", name: "NPC decision", type: "npc", isOwner: true },
        attacker = { uuid: "Actor.attacker", isOwner: true },
        check = { actorUuid: attacker.uuid, checkKind: "attack", rawTotal: 18, effectiveTotal: 18, attackContext: {} },
        original = {
          targetUuid: npc.uuid,
          targetName: npc.name,
          defense: 15,
          total: 18,
          hit: true,
          hits: 1,
          margin: 3
        };
      let review = beginNpcHitDefense(check, original, {
        id: "review",
        attackerUuid: attacker.uuid,
        targetUuid: npc.uuid,
        session: "session",
        scene: "scene"
      });
      if (stage === "miss")
        review = addNpcHitDefenseDie(review, check, {
          id: "die",
          sourceUuid: "ChatMessage.die",
          die: 6,
          rolls: [4],
          total: 4
        });
      if (stage === "finalizing")
        review = { ...review, state: "finalizing", final: npcHitDefenseOutcome(review, check) };
      const attack = { uuid: "ChatMessage.attack", flags: { spycraft2: { ...check, npcDefensePending: review } } };
      globalThis.fromUuid = async uuid => [npc, attacker, attack].find(doc => doc.uuid === uuid);
      globalThis.game = {
        user: { id: "gc", isGM: true },
        messages: [attack],
        settings: {
          get: (_scope, key) =>
            ({
              usagePeriods: { session: "session", scene: "scene" },
              sceneState: { scene: "scene", dramatic: true },
              gcActionDice: { session: "session", value: 5 }
            })[key]
        }
      };
      await reviewNpcHitDefense(attack);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      await expect(page.getByRole("combobox", { name: "Decision", exact: true })).toBeVisible();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
      globalThis.fromUuid = oldFromUuid;
    }
  });

test("purchase-time skill policy review keeps the historical choice and final controls reachable at720px", async ({
  page
}) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { id: "gc", isGM: true } };
    const progression = Array.from({ length: 20 }, () => ({ classId: "soldier", skills: {} }));
    await reviewSkillPurchasePolicy({
      uuid: "Actor.skill-history",
      name: "Skill history",
      type: "agent",
      isOwner: true,
      system: { campaignEffects: { allSkillsClass: 1 } },
      toObject: () => ({ system: { progression } })
    });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole("combobox", { name: "Career level", exact: true }).selectOption("20");
    await page
      .getByRole("combobox", { name: "Rules at that level's skill purchase", exact: true })
      .selectOption("normal");
    await page.getByLabel("Source or review note", { exact: true }).fill("Original normal-cost season");
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("scene disposition source and expiry controls remain reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game,
    oldRandom = foundry.utils.randomID;
  try {
    foundry.utils.randomID = () => "layout-scene-effect";
    globalThis.game = {
      user: { id: "gc", isGM: true },
      time: { worldTime: 0 },
      settings: { get: () => ({ scene: "s1" }) },
      actors: [{ uuid: "Actor.acting", name: "Acting character", type: "agent" }]
    };
    await manageSceneDisposition({
      uuid: "Actor.target",
      name: "PC target",
      type: "agent",
      isOwner: true,
      system: {},
      flags: {}
    });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByLabel("Source check, ability or rule", { exact: true }).fill("Successful Influence");
    await page.getByLabel("Source occurrence (check link or unique use)", { exact: true }).fill("ChatMessage.source");
    await page.getByLabel("Seconds remaining before the source ends (blank for scene end)", { exact: true }).fill("30");
    await expect(page.locator('option[value="end"]')).toBeDisabled();
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
    foundry.utils.randomID = oldRandom;
  }
});

test("disposition target selection and confirmation remain reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = game;
  try {
    globalThis.game = {
      ...oldGame,
      user: { id: "gc", isGM: true },
      actors: [
        {
          uuid: "Actor.disposition-target",
          type: "npc",
          name: "Target NPC",
          isOwner: true,
          system: { npcType: "special", disposition: { base: "friendly" } }
        }
      ]
    };
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      skillTotals: { impress: { name: "Impress", ability: "cha", totals: [{ ability: "cha", total: 3 }] } }
    };
    await a.rollSkill("impress", "cha", { initialCheck: "persuasion" });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page
      .getByRole("combobox", { name: "Disposition target", exact: true })
      .selectOption("Actor.disposition-target");
    await expect(page.locator('[name="dispositionTargetConfirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("Paranoid NPC skill circumstances and roll confirmation remain reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = game;
  try {
    globalThis.game = {
      ...oldGame,
      user: { id: "gc", isGM: true },
      i18n: { localize: String },
      actors: [
        {
          uuid: "Actor.npc-target",
          name: "Actual NPC target",
          type: "npc",
          isOwner: true,
          system: { npcType: "special", disposition: { base: "friendly" } }
        }
      ]
    };
    await rollNpcSkill({
      name: "QA special NPC",
      isOwner: true,
      system: {
        npcType: "special",
        npcProfile: { enabled: false },
        campaignEffects: { surpriseStealthMorale: 4, socialCheckMorale: -4 }
      }
    });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('select[name="key"]').selectOption("blend");
    await page.locator('[name="surprise"]').check();
    await page.locator('select[name="key"]').selectOption("impress/persuasion");
    await page.locator('[name="surprise"]').uncheck();
    await page.locator('[name="persuadingAction"]').check();
    await page.locator('[name="dispositionTargetUuid"]').selectOption("Actor.npc-target");
    await expect(page.locator('[name="dispositionTargetConfirmed"]')).toHaveCount(0);
    await page.locator('select[name="key"]').selectOption("athletics/grapple");
    await expect(page.locator('[name="grappleHoldingTwo"]')).toBeVisible();
    await page.locator('[name="grappleHoldingTwo"]').check();
    await page.locator('[name="grappleDamageConversion"]').check();
    await page.locator('[name="grappleConversionFrom"]').selectOption("lethal");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

for (const theme of ["light", "dark"])
  test(`NPC pinned escape selects its opposed check and keeps declarations and confirmation reachable in ${theme}`, async ({
    page
  }) => {
    const prior = content,
      oldGame = game;
    try {
      globalThis.game = { ...oldGame, i18n: { localize: String } };
      await rollNpcSkill(
        {
          name: "Pinned NPC",
          isOwner: true,
          system: { npcType: "special", npcProfile: { enabled: false }, conditionContext: { pinned: true } }
        },
        null,
        { initialSkill: "athletics/restraint-escape" }
      );
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page
        .locator("dialog")
        .evaluate((dialog, theme) => dialog.classList.add("spycraft2", `theme-${theme}`), theme);
      await expect(page.locator('[name="key"]')).toHaveValue("athletics/restraint-escape");
      await page.locator('[name="grappleProficient"]').selectOption("false");
      await page.locator('[name="grappleSizeDifference"]').fill("1");
      await expect(page.locator('[name="grappleContextConfirmed"]')).toHaveCount(0);
      await page.locator('[name="grappleAllSourcesConfirmed"]').check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

test("reserved combat persuasion shows its fixed target guidance and no unrelated disposition selector at720px", async ({
  page
}) => {
  const prior = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      skillTotals: {
        impress: { name: "Impress", ability: "cha", totals: [{ ability: "cha", total: 3 }] }
      }
    };
    await a.rollSkill("impress", "cha", {
      initialCheck: "persuasion",
      combatPersuasion: {
        id: "claim",
        npcUuid: "Actor.target",
        combatId: "combat",
        side: "team"
      }
    });
    await render(page, 720);
    expect(await page.locator('[name="dispositionTargetUuid"]').count()).toBe(0);
    await expect(
      page.getByText("Combat persuasion uses the target and attitude confirmed for this side's attempt.", {
        exact: true
      })
    ).toBeVisible();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
  }
});

for (const mode of ["eligibility", "session", "award", "settlement"])
  test(`Crossroads XP ${mode} keeps source fields and confirmation reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = game;
    try {
      globalThis.game = { ...game, user: { id: "gc", isGM: true } };
      const system = {
        level: 19,
        crossroadsTitle: "crafty",
        xp: 1000,
        worldTime: 8,
        usagePeriods: {
          mission: "m",
          session: "s",
          missionCareerLevels: {
            version: 1,
            mission: "m",
            levels: { "Actor.title-layout": 19 },
            crossroadsTitles: { "Actor.title-layout": "crafty" }
          }
        }
      };
      if (mode === "award") {
        system.crossroadsTitle = "";
        system.subplots = [
          { name: "Completed one", kind: "standard", complete: true },
          { name: "Completed two", kind: "standard", complete: true },
          { name: "Actual Crossroads story", kind: "seasoned", complete: false }
        ];
      }
      const actor = {
        uuid: "Actor.title-layout",
        name: "QA Crossroads",
        type: "agent",
        isOwner: true,
        system,
        usagePeriods: system.usagePeriods,
        flags: {}
      };
      if (mode === "eligibility") await reviewCrossroadsMissionXP(actor);
      else if (mode === "session") await reviewCrossroadsSession(actor);
      else if (mode === "award") await completeCrossroads(actor);
      else await ActorActionDice(class {}).prototype.settleMissionXP.call(actor);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (mode === "award") {
        await page.getByRole("combobox", { name: "Crossroads Subplot", exact: true }).selectOption("2");
        await page.locator('[name="note"]').fill("GC confirmed completion and entry requirements");
        await page.locator('[name="confirmed"]').check();
      } else if (mode !== "settlement") {
        await page
          .getByRole("combobox", {
            name: mode === "session" ? "Title eligible for this session" : "Title eligible for this mission"
          })
          .selectOption("weathered");
        await page.locator('[name="note"]').fill("Title eligibility checked");
        await page.locator('[name="confirmed"]').check();
      } else {
        await page.locator('[name="additionalXP"]').fill("100");
        await page.locator('[name="additionalExcludesCrossroads"]').check();
        await page.locator('[name="missionCompleteConfirmed"]').check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

test("new-level favored items keep the full selection and confirmation reachable at 720px", async ({ page }) => {
  const prior = content,
    oldGame = game;
  try {
    globalThis.game = { ...game, user: { id: "gc", isGM: true } };
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `gear${i}`,
      uuid: `Actor.level.Item.gear${i}`,
      name: `Favored item ${i}`,
      type: "gear",
      system: { possessionSource: "favoredGear", possessionApproved: true, caliber: 3 }
    }));
    const system = {
      level: 10,
      actionDice: { value: 3 },
      usagePeriods: { session: "s1", mission: "m1" },
      activeFeatSelections: items.map(() => ({ name: "Favored Gear" })),
      worldTime: 10
    };
    await recordFavoredGearLevelChoices(
      { uuid: "Actor.level", type: "agent", isOwner: true, system, items, flags: {}, actionDiceFundingSystem: system },
      { missionCaliber: 2 }
    );
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator("body")).toContainText("Favored item 11");
    await page.locator('[name="emptyStartConfirmed"]').check();
    await page.locator('[name="note"]').fill("Complete selection reviewed");
    await page.locator('[name="confirmed"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("the NPC Damage save keeps the campaign stress choice and roll control reachable at 720px", async ({ page }) => {
  const prior = content;
  try {
    await npcDamageSave({
      uuid: "Actor.npc-stress-layout",
      name: "QA NPC",
      isOwner: true,
      system: { npcType: "standard", threatLevel: 1, campaignEffects: { stressDamageMultipliers: [2] } }
    });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('[name="kind"]').selectOption("stress");
    await page.locator('[name="campaignStressAdjusted"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
  }
});

test("the Grapple settlement exposes opening Size context and keeps confirmation reachable at 720px", async ({
  page
}) => {
  const prior = content;
  try {
    await settleGrapple({ isOwner: true, uuid: "Actor.grapple-layout", system: {} });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('[name="sizeDifference"]').fill("-1");
    await page.locator('[name="otherGrapplers"]').fill("7");
    await page.locator('[name="heldOpponents"]').fill("1");
    await page.locator('[name="secondOpponentBenefit"]').check();
    await expect(page.locator('[name="grappleContextConfirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
  }
});
for (const review of [false, true])
  test(`favored item ${review ? "history review" : "session settlement"} keeps its final choices reachable at 720px`, async ({
    page
  }) => {
    const prior = content,
      oldGame = globalThis.game,
      oldConfig = globalThis.CONFIG,
      oldRandom = foundry.utils.randomID;
    try {
      foundry.utils.randomID = () => "favoredlayout";
      game = { user: { isGM: true, id: "gc" }, combats: [], settings: { get: () => ({}) } };
      const items = Array.from({ length: 12 }, (_, i) => ({
        uuid: `Actor.layout.Item.${i}`,
        id: `item${i}`,
        name: `Favored item ${i}`,
        type: "gear",
        system: { possessionSource: "favoredGear", possessionApproved: true, caliber: review ? 1 : 3 }
      }));
      const system = {
        level: 9,
        worldTime: 0,
        activeFeatSelections: items.map(() => ({ name: "Favored Gear" })),
        actionDice: { value: 30, die: 6 },
        usagePeriods: { session: "layout", mission: "m" },
        bonusActionDice: {}
      };
      const actor = {
        uuid: "Actor.layout",
        name: "Layout agent",
        type: "agent",
        isOwner: true,
        items,
        system,
        actionDiceFundingSystem: system,
        flags: {},
        usagePeriods: system.usagePeriods,
        async update(patch) {
          for (const [path, value] of Object.entries(patch)) {
            const keys = path.split(".");
            let node = this;
            for (const key of keys.slice(0, -1)) node = node[key] ??= {};
            node[keys.at(-1)] = structuredClone(value);
          }
          return this;
        }
      };
      CONFIG = { SPYCRAFT: { tables: { levels: { 9: { actionDie: 6 } } } } };
      if (review) await reviewFavoredGearSession(actor, { missionCaliber: 2 });
      else await settleFavoredGearSession(actor, { missionCaliber: 1, fresh: true });
      await render(page, 720);
      if (review) {
        await page.locator('[name="access_11"]').selectOption("available");
        await page.locator('[name="remaining_11"]').fill("1");
        await page.locator('[name="note"]').fill("Balances verified");
        await page.locator('[name="confirmed"]').check();
      } else await page.locator('[name="choice_11"]').selectOption("forfeit");
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
      await page.locator("#confirm").click();
      await expect(page.locator("#confirm")).toBeFocused();
    } finally {
      content = prior;
      globalThis.game = oldGame;
      globalThis.CONFIG = oldConfig;
      foundry.utils.randomID = oldRandom;
    }
  });
test("combat persuasion side assignments remain reachable with a large cast at 720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    const actors = Array.from({ length: 20 }, (_, i) => ({ uuid: `Actor.${i}`, name: `Combat character ${i}` }));
    const combat = { id: "persuasion-layout", started: true, combatants: actors.map(actor => ({ actor })) };
    globalThis.game = { user: { isGM: true }, combat, combats: { get: () => combat }, messages: [] };
    await manageCombatPersuasion({
      name: "Uncommitted NPC",
      type: "npc",
      isOwner: true,
      system: { npcType: "standard" }
    });
    await render(page, 720);
    await page.locator('[name="action"]').selectOption("roll");
    await page.locator('[name="side_19"]').fill("Other side");
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    await page.locator("#confirm").click();
    await expect(page.locator("#confirm")).toBeFocused();
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});
test("interrupted delivery recovery keeps the total and GC review reachable at 720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { isGM: true, id: "gc" }, settings: { get: () => ({}) } };
    const attempt = {
      id: "delivery",
      epoch: "mission",
      kind: "request",
      status: "pending",
      success: null,
      dc: 20,
      location: "nearCity"
    };
    const actor = {
      uuid: "Actor.layout-delivery",
      type: "agent",
      isOwner: true,
      system: {
        usagePeriods: { mission: "mission" },
        missionReserves: { epoch: "mission", attempts: { delivery: attempt } }
      }
    };
    const check = {
      actorUuid: actor.uuid,
      rawTotal: 30,
      effectiveTotal: 30,
      resolved: true,
      successConfirmed: true,
      gearAttempt: { id: "delivery", epoch: "mission", success: true }
    };
    const message = { uuid: "ChatMessage.layout-delivery", flags: { spycraft2: check }, rolls: [] };
    check.gearAttempt.settlement = {
      version: 2,
      stage: "rolling",
      id: "reservation",
      actorUuid: actor.uuid,
      messageUuid: message.uuid,
      epoch: "mission",
      attemptId: "delivery",
      before: structuredClone(attempt),
      finalTotal: 30,
      baseRolls: [],
      evidence: rollEvidence({ ...check, resolved: false, successConfirmed: undefined })
    };
    await finishGearAcquisition(actor, message);
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByLabel("Delivery roll total", { exact: true }).fill("7");
    await page.getByLabel("GC review note", { exact: true }).fill("Original dice checked");
    await page.locator('[name="confirmed"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    await page.locator("#confirm").click();
    await expect(page.locator("#confirm")).toBeFocused();
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("a fall without a check keeps distance and surface reachable at 720px", async ({ page }) => {
  const prior = content;
  try {
    await recordUncontrolledFall({ type: "agent", isOwner: true });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByLabel("Fall distance (feet)", { exact: true }).fill("50");
    await page.getByRole("combobox", { name: "Landing surface" }).selectOption("fluid");
    await page.locator('[name="softSurface"]').check();
    await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    await page.locator("#confirm").click();
    await expect(page.locator("#confirm")).toBeFocused();
  } finally {
    content = prior;
  }
});

for (const recovery of [false, true])
  test(`Falling ${recovery ? "recovery" : "landing"} dialog keeps its final controls reachable at 720px`, async ({
    page
  }) => {
    const prior = content,
      oldGame = globalThis.game;
    try {
      globalThis.game = { user: { isGM: true }, settings: { get: () => ({}) } };
      const check = {
        actorUuid: "Actor.layout-fall",
        checkKind: "skill",
        skillKey: "acrobatics",
        checkId: "falling",
        resolved: true,
        effectiveTotal: 10,
        fallDistance: { version: 1, actualDistanceFeet: 30, damageDistanceFeet: 30 }
      };
      const message = { uuid: "ChatMessage.layout-fall", flags: { spycraft2: check } };
      const actor = { uuid: check.actorUuid, isOwner: true, flags: {} };
      if (recovery)
        actor.flags = {
          spycraft2: {
            fallingResults: {
              [encodeURIComponent(message.uuid).replaceAll(".", "%2E")]: {
                actorUuid: actor.uuid,
                evidence: rollEvidence(check),
                state: "reserved",
                context: { surface: "solid" }
              }
            }
          }
        };
      await resolveFallingDamage(actor, message);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (recovery) {
        await page.getByLabel("D6 results (comma separated)", { exact: true }).fill("6, 4, 3");
        await page.getByLabel("GC review note", { exact: true }).fill("Dice confirmed");
      } else {
        await page.getByRole("combobox", { name: "Landing surface" }).selectOption("fluid");
        await page.locator('[name="diving"]').check();
        await page.getByLabel("Water depth (feet)", { exact: true }).fill("10");
      }
      if (recovery) await page.locator('[name="confirmed"]').check();
      else await expect(page.locator('[name="confirmed"]')).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
      await page.locator("#confirm").click();
      await expect(page.locator("#confirm")).toBeFocused();
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

test("Cakewalk's Intel dialog keeps every skill and the confirmation reachable at 720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = {
      user: { isGM: true },
      settings: { get: (_id, key) => (key === "campaign" ? { qualities: ["cakewalk"] } : { mission: "qa" }) }
    };
    await selectCakewalkSkills({ type: "agent", isOwner: true, system: { abilities: { int: { mod: 2 } } } });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const key of Object.keys(cfg.skills)) {
      const field = page.locator(`[name="skill-${key}"]`);
      await field.scrollIntoViewIfNeeded();
      await expect(field).toBeVisible();
    }
    await page.locator('[name="intelPhaseConfirmed"]').check();
    await page.locator('[name="review"]').check();
    await page.getByLabel("GC review note", { exact: true }).fill("Original Intel choices checked");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    await page.locator("#confirm").click();
    await expect(page.locator("#confirm")).toBeFocused();
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("Modular's creation trade keeps every tree, review note and confirmation reachable at 720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => ({}) } };
    const C = ActorProgression(class {});
    const a = Object.assign(new C(), {
      type: "agent",
      uuid: "Actor.modular-layout",
      isOwner: true,
      system: {
        level: 1,
        abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
        progression: [{ classId: "test", skills: {}, vitality: 8 }]
      },
      flags: {
        spycraft2: {
          creationPolicy: creationPolicyRecord(
            { modularCreation: 1 },
            { confirmed: true, note: "Original campaign checked" }
          )
        }
      },
      items: [
        {
          id: "test",
          type: "class",
          name: "Test",
          system: {
            identifier: "test",
            table: [],
            bonuses: Object.keys(cfg.featTrees).map(tree => ({ target: `featSlots.${tree}`, value: "1", level: 1 }))
          }
        }
      ]
    });
    await a.configureModularCreation();
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByLabel("Additional feats", { exact: true }).fill("2");
    for (const tree of Object.keys(cfg.featTrees)) {
      const input = page.locator(`[name="surrender-${tree}"]`);
      await input.scrollIntoViewIfNeeded();
      await expect(input).toBeVisible();
    }
    await page.getByLabel("Source or review note", { exact: true }).fill("Original creation sheet checked");
    await page.locator('[name="confirmed"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    await page.locator("#confirm").focus();
    await expect(page.locator("#confirm")).toBeFocused();
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});
async function render(page, height, markup = content) {
  await page.setViewportSize({ width: 1100, height });
  await page.setContent(
    `<style>${css}\nbody{margin:0;font:16px sans-serif}dialog{display:block;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:560px;max-height:none;margin:0;padding:20px}form{display:flex;flex-direction:column;gap:12px}label{display:block;margin:6px 0}select,input{font-size:16px}footer{display:flex;justify-content:end}button{padding:10px}</style><dialog open><form><h2>Electronics</h2>${markup}<footer><button type="button" id="confirm">Confirm</button></footer></form></dialog>`
  );
  // Foundry keeps the initial top position when details expand; do not recenter the taller dialog.
  const initialTop = await page.locator("dialog").evaluate(el => el.getBoundingClientRect().top);
  await page.locator("dialog").evaluate((el, top) => {
    el.style.top = `${top}px`;
    el.style.transform = "translateX(-50%)";
  }, initialTop);
  await page.locator("details").evaluateAll(details =>
    details.forEach(detail => {
      detail.open = true;
    })
  );
}
test("fire-source selection keeps fifteen named fires and the final action reachable at 720px", async ({ page }) => {
  const prior = content;
  try {
    const fireSources = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => [
        `fire${i}`,
        { label: `Warehouse fire ${i}: loading bay and upper storage`, suffered: i, scarChecked: false }
      ])
    );
    await exposeToFire({ isOwner: true, system: { hazards: { fireSources } } });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('[name="sourceId"] option')).toHaveCount(16);
    await page.locator('[name="sourceId"]').selectOption("fire14");
    await page.locator('[name="damage"]').fill("25");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    content = prior;
  }
});

test("fire-history review keeps cumulative damage, prior scarring and the GC note reachable at 720px", async ({
  page
}) => {
  const prior = content,
    oldGame = game;
  try {
    globalThis.game = { ...game, user: { id: "gc", isGM: true } };
    await reviewFireSource(
      {
        isOwner: true,
        system: {
          hazards: {
            fireSources: {
              legacy: { label: "Earlier warehouse fire", suffered: 12, scarChecked: false, needsReview: true }
            }
          }
        }
      },
      "legacy"
    );
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('[name="suffered"]').fill("32");
    await page
      .locator('[name="note"]')
      .fill("Verified initial damage and later rounds; no scarring dice have been rolled.");
    await expect(page.locator('[name="scarChecked"]')).toBeVisible();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("expert entry review remains reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => false } };
    const actor = new (ActorProgression(class {}))();
    Object.assign(actor, {
      type: "agent",
      isOwner: true,
      uuid: "Actor.entry-layout",
      items: [
        {
          id: "brawler",
          name: "Brawler",
          type: "class",
          system: {
            identifier: "brawler",
            expert: true,
            requirements: { type: "feat", name: "Improvised Weapon Basics" }
          }
        }
      ],
      system: {
        progression: Array.from({ length: 5 }, (_, i) => ({
          classId: i === 4 ? "brawler" : "soldier",
          careerEntryId: `career${i}`,
          skills: {}
        }))
      }
    });
    await actor.reviewExpertEntry();
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page
      .getByLabel("Original source or ruling", { exact: true })
      .fill("Original career record reviewed before the first expert level");
    await page.locator('[name="metAtEntry"]').check();
    await page.locator('[name="confirmed"]').check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

test("Count history review remains reachable at720px", async ({ page }) => {
  const prior = content,
    oldGame = globalThis.game;
  try {
    const actor = {
      uuid: "Actor.count-layout",
      name: "Count recovery character",
      isOwner: true,
      flags: {
        spycraft2: {
          countShifts: {
            "trigger-kickCount": {
              sourceUuid: "ChatMessage.count",
              actorUuid: "Actor.count-layout",
              label: "Kick",
              amount: -2,
              round: 3,
              state: "recorded"
            }
          }
        }
      }
    };
    globalThis.game = { user: { id: "gc", isGM: true }, actors: [actor], settings: { get: () => false } };
    await reviewCountDialog({ uuid: "ChatMessage.count", flags: { spycraft2: {} } });
    await render(page, 720);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page
      .getByLabel("History and later actions", { exact: true })
      .fill("Recorded original round and later initiative order");
    await page.getByLabel("Reviewed current Count", { exact: true }).fill("27");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(720);
  } finally {
    content = prior;
    globalThis.game = oldGame;
  }
});

for (const stage of ["legacy", "hits", "target"])
  test(`damage ${stage} recovery controls remain reachable at720px`, async ({ page }) => {
    const prior = content,
      oldGame = globalThis.game;
    try {
      const actor = {
        uuid: "Actor.damage-layout",
        name: "Damage recovery target",
        type: "agent",
        isOwner: true,
        flags: { spycraft2: {} }
      };
      const message = {
        id: "attack",
        flags: {
          spycraft2: { actorUuid: actor.uuid, attackResolution: { hits: 3 }, sourceAttack: { claimId: "savedhit" } }
        }
      };
      globalThis.game = { user: { id: "gc", isGM: true }, actors: [actor], settings: { get: () => false } };
      if (stage === "hits")
        actor.flags.spycraft2.attackDamageHits = {
          attack: { slots: [{ claimId: "savedhit", index: 1, state: "needsReview" }] }
        };
      if (stage === "target") {
        actor.flags.spycraft2.damageApplications = { "hit-savedhit": { state: "needsReview" } };
        await reviewTargetDamageDialog(message);
      } else await reviewDamageHitDialog(actor, message);
      await render(page, 720);
      await page.setViewportSize({ width: 1280, height: 720 });
      if (stage === "legacy") await page.getByLabel("Hits already rolled", { exact: true }).fill("2");
      else await expect(page.getByRole("combobox", { name: "Decision", exact: true })).toBeVisible();
      if (stage === "target") await page.getByLabel("What actually happened", { exact: true }).fill("Effects reviewed");
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(720);
    } finally {
      content = prior;
      globalThis.game = oldGame;
    }
  });

for (const height of [800, 1000])
  test(`all expanded skill options scroll while confirmation remains reachable at ${height}px`, async ({ page }) => {
    await render(page, height);
    const options = page.locator(".spycraft2-roll-options");
    await expect(options).toHaveCount(1);
    expect(await options.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.locator("[name=secret]").scrollIntoViewIfNeeded();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    await page.locator("#confirm").click();
  });
test("negative control reproduces inaccessible confirmation without the options height limit", async ({ page }) => {
  await render(page, 800);
  await page.locator(".spycraft2-roll-options").evaluate(el => {
    el.style.maxHeight = "none";
    el.style.overflow = "visible";
  });
  const rect = await page.locator("#confirm").boundingBox();
  expect(rect.y < 0 || rect.y + rect.height > 800).toBe(true);
});

test("Cleave target controls contain long actor names and keep classification and confirmation reachable", async ({
  page
}) => {
  const { characterTargetContent } = await import("../../module/apps/character-target.mjs"),
    previous = globalThis.game,
    target = { uuid: "Actor.longTarget", type: "npc", name: "LongTargetName".repeat(100), isOwner: true },
    source = { system: { activeFeatNames: ["Cleave Mastery"] } };
  let samples;
  try {
    globalThis.game = { ...previous, user: { isGM: true, targets: new Set() }, actors: [target], combats: [] };
    samples = [
      characterTargetContent(source),
      characterTargetContent(source, { targetActorUuid: target.uuid }, { fixedTargetUuid: target.uuid })
    ];
  } finally {
    globalThis.game = previous;
  }
  for (const sample of samples) {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.setContent(
      `<style>${css}\nbody{margin:0;font:16px sans-serif}dialog{display:block;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:560px;margin:0;padding:20px}form{display:flex;flex-direction:column;gap:12px}footer{display:flex;justify-content:end}</style><dialog open><form><h2>Attack target</h2><div class="spycraft2-roll-options">${sample}</div><footer><button id="confirm" type="button">Confirm</button></footer></form></dialog>`
    );
    const options = page.locator(".spycraft2-roll-options");
    expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator("[name=targetCharacterType]").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(800);
    await page.locator("#confirm").click();
  }
});

test("Hard Core Influence fields remain usable with all skill options expanded", async ({ page }) => {
  const previous = content,
    source = new SpycraftActor();
  source.items = [];
  source.system = {
    activeFeatNames: ["Hard Core"],
    skillTotals: { impress: { name: "Impress", ability: "cha", totals: [{ ability: "cha", total: 3 }] } }
  };
  try {
    await source.rollSkill("impress");
    await render(page, 800);
    await page.locator("[name=hardCore]").check();
    await page.locator("[name=hardCoreTarget]").fill("QA watch officer");
    await page.locator("[name=hardCoreDisposition]").selectOption("hostile");
    await page.locator("[name=influenceDuration]").selectOption("slow");
    await page.locator("[name=hardCoreNPCConfirmed]").check();
    const options = page.locator(".spycraft2-roll-options");
    expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(800);
    await page.locator("#confirm").click();
  } finally {
    content = previous;
  }
});

test("Charmer and Hard Core declarations use distinct controls and keep confirmation reachable together", async ({
  page
}) => {
  const previous = content,
    source = new SpycraftActor();
  source.items = [];
  source.system = {
    activeFeatNames: ["Charmer", "Hard Core"],
    skillTotals: { impress: { name: "Impress", ability: "cha", totals: [{ ability: "cha", total: 3 }] } }
  };
  try {
    await source.rollSkill("impress");
    await render(page, 800);
    await page.locator("[name=charmer]").check();
    await page.locator("[name=charmerTarget]").fill("QA merchant");
    await page.locator("[name=charmerDisposition]").selectOption("friendly");
    await page.locator("[name=charmerDuration]").selectOption("slow");
    await page.locator("[name=charmerNPCConfirmed]").check();
    await expect(page.locator("[name=influenceDuration]")).toHaveCount(1);
    await expect(page.locator("[name=charmerDuration]")).toHaveCount(1);
    const options = page.locator(".spycraft2-roll-options");
    expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(800);
    await page.locator("#confirm").click();
  } finally {
    content = previous;
  }
});

test("pursuit role selectors remain distinct and reachable with every skill option expanded", async ({ page }) => {
  const previous = content,
    source = new SpycraftActor();
  source.items = [];
  source.system = {
    activeFeatNames: ["Escape and Evasion Training", "Always Get Your Man"],
    skillTotals: { survival: { name: "Survival", ability: "wis", totals: [{ ability: "wis", total: 3 }] } }
  };
  try {
    await source.rollSkill("survival");
    await render(page, 800);
    await expect(page.locator("[name=manhuntRole]")).toHaveCount(1);
    await expect(page.locator("[name=chaseRole]")).toHaveCount(1);
    await page.locator("[name=manhuntRole]").selectOption("prey");
    await page.locator("[name=chaseRole]").selectOption("predator");
    const options = page.locator(".spycraft2-roll-options");
    expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(800);
    await page.locator("#confirm").click();
  } finally {
    content = previous;
  }
});

test("free Maneuver and legal-action controls remain distinct, show the scene allowance and leave confirmation reachable", async ({
  page
}) => {
  await render(page, 800, wheelContent);
  await expect(page.locator("[name=wheelFreeManeuver]")).toHaveCount(1);
  await expect(page.locator("[name=wheelFreeActionConfirmed]")).toHaveCount(1);
  await expect(page.locator("body")).toContainText("2 / 2 uses this scene");
  await page.locator("[name=wheelFreeManeuver]").check();
  await page.locator("[name=wheelFreeActionConfirmed]").check();
  await page.locator("[name=oneHanded]").check();
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("Closed Course requires two distinct sight-line declarations with reachable synergy and confirmation controls", async ({
  page
}) => {
  await render(page, 800, courseContent);
  await expect(page.locator("[name=closedCourseSeesYou]")).toHaveCount(1);
  await expect(page.locator("[name=closedCourseSeesVehicle]")).toHaveCount(1);
  await page.locator("[name=closedCourseSeesYou]").check();
  await expect(page.locator("[name=closedCourseSeesVehicle]")).not.toBeChecked();
  await page.locator("[name=closedCourseSeesVehicle]").check();
  await page.locator("[name=synergySkill]").selectOption("drive");
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("Forensic Genius task declarations preserve challenge bounds and reachable confirmation", async ({ page }) => {
  await render(page, 800, forensicContent);
  await page.locator("[name=complexAnalysisTask]").check();
  const n = page.locator("[name=analysisBaseChallenges]");
  await expect(n).toHaveAttribute("min", "2");
  await expect(n).not.toHaveAttribute("max");
  await n.fill("16");
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("Complex Analysis Task controls keep creation, receipt settlement and confirmation reachable", async ({
  page
}) => {
  await render(page, 800, taskContent);
  await page.locator("[name=action]").selectOption("create");
  await page.locator("[name=title]").fill("Examine the recovered evidence");
  await page.locator("[name=baseChallenges]").fill("16");
  await expect(page.locator("[name=baseChallenges]")).not.toHaveAttribute("max");
  await page.locator("[name=unpressuredConfirmed]").check();
  await page.locator("[name=timeLimitSeconds]").fill("3600");
  await expect(page.locator("[name=deadlineElapsedConfirmed]")).toHaveCount(1);
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
  await expect(page.locator("[name=sourceEffectsResolved]")).toHaveCount(1);
  await expect(page.locator("[name=errorActivationDeclinedConfirmed]")).toHaveCount(1);
  await page.locator("[name=errorActivationDeclinedConfirmed]").check();
  await expect(page.locator("[name=sourceEffectsResolved]")).not.toBeChecked();
});

test("the real Resolve pressure dialog has a separate task section, Con check, DC and reachable confirmation", async ({
  page
}) => {
  await render(page, 800, pressureContent);
  await page.locator("[name=check]").selectOption("task-pressure");
  await page.locator("[name=analysisTaskId]").selectOption("task_layout");
  await page.locator("[name=taskChallengeDC]").fill("12");
  await page.locator("[name=taskChallengeDCConfirmed]").check();
  await expect(page.locator("summary").filter({ hasText: "Complex Analysis Task" })).toHaveCount(1);
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("frozen stress recovery displays the retained die and keeps the valid choice and confirmation reachable", async ({
  page
}) => {
  await render(page, 800, recoveryContent);
  await expect(page.locator("body")).toContainText("Frozen stress die: 4");
  await expect(page.locator("[name=action] option[value=reviewUndo]")).toHaveCount(0);
  await page.locator("[name=action]").selectOption("reviewKeep");
  await page.locator("[name=reason]").fill("Retain the stress die after checking the receipt.");
  await page.locator("[name=confirmed]").check();
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("Old School target qualification keeps its fields and confirm button reachable", async ({ page }) => {
  const previous = content;
  try {
    const { oldSchoolContext } = await import("../../module/apps/old-school.mjs");
    await oldSchoolContext({ system: { activeFeatNames: ["Old School"] } }, { ability: "cha", checkKind: "ability" });
    await render(page, 800, content);
    await page.locator("[name=apply]").check();
    await page.locator("[name=target]").fill("Veteran agent");
    await page.locator("[name=targetLevel]").fill("6");
    await page.locator("[name=missionThreatLevel]").fill("6");
    await page.locator("[name=sharedClassAbility]").fill("Accurate");
    await page.locator("[name=sharedFeats]").fill("Training\nCharmer\nCareer Agent");
    await expect(page.locator("[name=confirmed]")).toHaveCount(0);
    const o = page.locator(".spycraft2-roll-options");
    expect(await o.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
  } finally {
    content = previous;
  }
});

test("Mark lists three independent skill choices and its GC disclosure keeps confirmation reachable", async ({
  page
}) => {
  const previous = content;
  try {
    const { useMark, discloseMark } = await import("../../module/apps/mark.mjs"),
      actor = { type: "agent", isOwner: true, flags: {}, system: {}, uuid: "Actor.markLayout" };
    await useMark(actor);
    const declaration = content;
    const record = {
      id: "mark_layout",
      version: 1,
      source: "Mark",
      target: "A veteran character",
      skills: ["athletics", "drive", "resolve"],
      lineOfSightConfirmed: true,
      freeActionConfirmed: true,
      session: "s",
      limitAtUse: 1,
      use: { epoch: "s", used: 1 },
      at: 126,
      disclosure: null
    };
    actor.flags = { spycraft2: { markObservations: { mark_layout: record } } };
    await discloseMark(actor, record.id);
    const disclosure = content;
    await render(page, 800, declaration);
    for (const [i, k] of ["athletics", "drive", "resolve"].entries())
      await page.locator("[name=skill" + (i + 1) + "]").selectOption(k);
    await page.locator("[name=target]").fill("Veteran character");
    for (const name of ["lineOfSightConfirmed", "freeActionConfirmed"])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
    await render(page, 800, disclosure);
    for (const k of record.skills) {
      await page.locator("[name=bonus_" + k + "]").fill("5");
      await page.locator("[name=context_" + k + "]").fill("Current normal total");
    }
    await page.locator("[name=confirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
  } finally {
    content = previous;
  }
});

test("fire-stress mode and the existing defense controls keep the full damage dialog scrollable", async ({ page }) => {
  const previous = content;
  try {
    const { applyAccumulatedDamage } = await import("../../module/apps/damage-ledger.mjs");
    await applyAccumulatedDamage({
      type: "agent",
      isOwner: true,
      system: {
        activeFeatNames: ["Firefighter Training"],
        accumulatedDamage: { version: 1, revision: 1, stress: 0, subdual: 0, pending: [] },
        survivalStats: { resistances: { stress: 2 }, resistanceSources: [] }
      },
      flags: {}
    });
    await render(page, 800, content);
    await page.locator("[name=damageMode]").selectOption("fireStressBeforeDefenses");
    await page.locator("[name=newDamage]").fill("13");
    await expect(page.locator("body")).toContainText("(not fire) damage");
    await expect(page.locator("[name=confirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
  } finally {
    content = previous;
  }
});

test("Jinx activation choice, payer funding and final confirmation stay reachable in the critical dialog", async ({
  page
}) => {
  const previous = content,
    actors = game.actors;
  try {
    const a = new SpycraftActor(),
      b = new SpycraftActor();
    for (const [x, id] of [
      [a, "actingLayout"],
      [b, "payerLayout"]
    ]) {
      x.uuid = "Actor." + id;
      x.id = id;
      x.name = id;
      // An agent pays for an NPC's error: the acting character is the NPC.
      x.type = id === "actingLayout" ? "npc" : "agent";
      x.isOwner = true;
      x.flags = {};
      x.items = [];
      x.system = {
        activeFeatNames: ["Jinx"],
        activeFeatSelections: [{ tree: "chance" }, { tree: "chance" }],
        actionDice: { value: 0, max: 3, die: 4 },
        resourceUses: {}
      };
    }
    game.actors = [a, b];
    await a.activateCritical({
      uuid: "ChatMessage.layout",
      flags: {
        spycraft2: {
          actorUuid: a.uuid,
          checkKind: "skill",
          skillKey: "mechanics",
          checkId: "repair",
          errorConfirmed: true
        }
      }
    });
    await render(page, 800, content);
    await page.locator("[name=jinx]").check();
    await page.locator("[name=payerId]").selectOption(b.id);
    await page.locator("[name=baseCost]").fill("1");
    await page.locator("[name=effect]").fill("GC-confirmed failure effect");
    await page.locator("[name=effectConfirmed]").check();
    await page.locator("[name=opponent]").check();
    await page.locator("[name=lineOfSight]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const bnd = await page.locator("#confirm").boundingBox();
    expect(bnd.y).toBeGreaterThanOrEqual(0);
    expect(bnd.y + bnd.height).toBeLessThanOrEqual(800);
  } finally {
    content = previous;
    game.actors = actors;
  }
});

test("Forensics task scope remains explicit beside the pressure and deadline choices", async ({ page }) => {
  await render(page, 800, taskContent);
  await page.locator("[name=forensicsOnlyConfirmed]").check();
  await page.locator("[name=baseChallenges]").fill("6");
  await page.locator("[name=unpressuredConfirmed]").check();
  await expect(page.locator("body")).toContainText("every logged Challenge uses Forensics");
  await expect(page.locator("body")).toContainText("Apply both reductions before the minimum 1");
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(800);
});

test("both Complex Analysis inputs reject one unmodified Challenge and accept two before reductions", async ({
  page
}) => {
  for (const [html, name] of [
    [forensicContent, "analysisBaseChallenges"],
    [taskContent, "baseChallenges"]
  ]) {
    await render(page, 800, html);
    const n = page.locator("[name=" + name + "]");
    await n.fill("1");
    expect(await n.evaluate(e => e.validity.rangeUnderflow)).toBe(true);
    await n.fill("2");
    expect(await n.evaluate(e => e.checkValidity())).toBe(true);
    await n.fill("100");
    expect(await n.evaluate(e => e.checkValidity())).toBe(true);
  }
});

test("disease and poison resistance controls on the save dialog keep confirmation reachable", async ({ page }) => {
  const previous = content,
    locale = game.i18n;
  game.i18n = { localize: s => s };
  try {
    for (const key of ["fort", "ref", "will"]) {
      const a = new SpycraftActor();
      a.system = {
        activeFeatNames: ["Disease Basics", "Poison Basics", "Swamp Training", "Firefighter Training"],
        conditionContext: { baffled: true },
        mentalLeapState: { fatigueSaveBonus: 2 }
      };
      await a.rollSave(key, { askContext: true });
      await render(page, 800, content);
      await page.locator("[name=disease]").check();
      await page.locator("[name=poison]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
  } finally {
    content = previous;
    game.i18n = locale;
  }
});

test("Superior Documentation cover-identity declaration remains usable with all Bluff options expanded", async ({
  page
}) => {
  const previous = content,
    a = new SpycraftActor();
  a.items = [];
  a.system = {
    activeFeatNames: ["Superior Documentation"],
    skillTotals: { bluff: { name: "Bluff", ability: "cha", totals: [{ ability: "cha", total: 5 }] } }
  };
  try {
    await a.rollSkill("bluff");
    await render(page, 800, content);
    await page.locator("[name=usingCoverIdentity]").check();
    await page.locator("[name=coverIdentityName]").fill("Dr. Jane Carter");
    await page.locator("[name=coverIdentityConfirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
    expect(await page.locator(".spycraft2-roll-options").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(
      true
    );
  } finally {
    content = previous;
  }
});

test("both Bug Basics Stash Item declarations remain usable with expanded skill options", async ({ page }) => {
  const previous = content;
  try {
    for (const key of ["sleightOfHand", "sneak"]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        activeFeatNames: ["Bug Basics"],
        skillTotals: { [key]: { name: cfg.skills[key].name, ability: "dex", totals: [{ ability: "dex", total: 5 }] } }
      };
      await a.rollSkill(key);
      await render(page, 800, content);
      await page.locator("[name=check]").selectOption("stash-item");
      await page.locator("[name=concealingBug]").check();
      await page.locator("[name=bugName]").fill("Button microphone");
      await page.locator("[name=bugConcealmentConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
  } finally {
    content = previous;
  }
});

test("distinct Threaten action and response controls keep participants, range, ready weapon and confirmation reachable", async ({
  page
}) => {
  const previous = content;
  try {
    for (const [key, id] of [
      ["intimidate", "threaten"],
      ["resolve", "resist-threaten"]
    ]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        activeFeatNames: ["CQB Basics", "CQB Mastery"],
        readiedRangedWeapons: [{ id: "gun", name: "Readied pistol" }],
        skillTotals: {
          [key]: {
            name: cfg.skills[key].name,
            ability: "wis",
            totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 5 }))
          }
        }
      };
      await a.rollSkill(key);
      await render(page, 800, content);
      await page.locator("[name=check]").selectOption(id);
      await page.locator("[name=threatenOpponentName]").fill("Opposing guard");
      await page.locator("[name=threatenOpponentConfirmed]").check();
      await page.locator("[name=threatenContextConfirmed]").check();
      await page.locator("[name=threatenWeaponId]").selectOption("gun");
      if (key === "intimidate") {
        await page.locator("[name=threatenDistanceFeet]").fill("30");
        await page.locator("[name=threatenVitalityLoss]").fill("5");
        await page.locator("[name=threatenInjuryFromYourAttacksConfirmed]").check();
      } else await page.locator("[name=threatenIncomingLegalConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
  } finally {
    content = previous;
  }
});

test("terrain cover controls remain usable in the Reflex, incoming Defense and Superior Cover dialogs", async ({
  page
}) => {
  const previous = content,
    locale = game.i18n;
  game.i18n = { localize: s => s };
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.flags = {};
    a.type = "agent";
    a.isOwner = true;
    a.system = { activeFeatNames: ["Home Turf", "Aquatic Training", "Superior Cover"], superiorCover: null };
    const { checkIncomingDefense } = await import("../../module/apps/incoming-defense.mjs"),
      { declareSuperiorCover } = await import("../../module/apps/superior-cover.mjs");
    for (const open of [
      () => a.rollSave("ref", { askContext: true }),
      () => checkIncomingDefense(a),
      () => declareSuperiorCover(a)
    ]) {
      await open();
      await render(page, 800, content);
      await page.locator("[name=sceneryCover]").selectOption("1");
      await page.locator("[name=homeTurfCover]").check();
      await page.locator("[name=partialSubmersionCover]").check();
      await expect(page.locator("[name=terrainCoverConfirmed]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
  } finally {
    content = previous;
    game.i18n = locale;
  }
});

test("opposing character source controls keep target selection and confirmation reachable on all three skill tabs", async ({
  page
}) => {
  const previous = content,
    actors = game.actors,
    user = game.user;
  game.user = { isGM: true };
  game.actors = [
    {
      id: "target",
      uuid: "Actor.target",
      name: "Observed target",
      type: "agent",
      isOwner: true,
      system: {
        activeFeatNames: ["Silver Tongue", "Zeroed"],
        abilities: { cha: { mod: 3 } },
        activeFeatSelections: [{ name: "Zeroed", tree: "covert" }]
      }
    }
  ];
  try {
    for (const key of ["senseMotive", "analysis", "investigation"]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        skillTotals: {
          [key]: {
            name: cfg.skills[key].name,
            ability: cfg.skills[key].abilities[0],
            totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 5 }))
          }
        }
      };
      await a.rollSkill(key);
      await render(page, 800, content);
      await page.locator("[name=targetSkillActorUuid]").selectOption("Actor.target");
      await expect(page.locator("[name=targetSkillConfirmed]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(800);
    }
  } finally {
    content = previous;
    game.actors = actors;
    game.user = user;
  }
});

test("Faceless target purpose and confirmation stay reachable on a general skill dialog", async ({ page }) => {
  const previous = content,
    actors = game.actors,
    user = game.user;
  game.user = { isGM: true };
  game.actors = [
    {
      id: "target",
      uuid: "Actor.target",
      name: "Faceless target",
      type: "agent",
      isOwner: true,
      system: { activeFeatNames: ["Faceless"] }
    }
  ];
  try {
    const key = "bureaucracy",
      a = new SpycraftActor();
    a.items = [];
    a.system = {
      skillTotals: {
        [key]: {
          name: cfg.skills[key].name,
          ability: cfg.skills[key].abilities[0],
          totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill(key);
    await render(page, 768, content);
    await page.locator("[name=targetSkillActorUuid]").selectOption("Actor.target");
    await page.locator("[name=targetSkillPurpose]").selectOption("past");
    await expect(page.locator("[name=targetSkillConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    game.actors = actors;
    game.user = user;
  }
});

test("Silver Tongue victory, correction and mission-end recovery dialogs keep their declarations and confirmation reachable", async ({
  page
}) => {
  const previous = content,
    actors = game.actors,
    user = game.user;
  game.user = { id: "GC", isGM: true };
  const source = {
      type: "agent",
      isOwner: true,
      uuid: "Actor.source",
      name: "Silver source",
      flags: {},
      system: { activeFeatNames: ["Silver Tongue"], usagePeriods: { mission: "mission1" } }
    },
    target = {
      type: "agent",
      isOwner: true,
      uuid: "Actor.target",
      name: "Target",
      flags: {},
      system: { abilities: { wis: { value: 8 } }, usagePeriods: { mission: "mission1" } }
    };
  game.actors = [source, target];
  try {
    const { silverVictoryPlan } = await import("../../module/rules/silver-tongue.mjs"),
      { settleSilverTongueVictory, correctSilverTongueVictory, recoverSilverTongueAtMissionEnd } =
        await import("../../module/apps/silver-tongue.mjs");
    await settleSilverTongueVictory(source);
    await render(page, 768, content);
    await page.locator("[name=targetActorUuid]").selectOption(target.uuid);
    await page.locator("[name=conflictId]").fill("mission1-seduction1");
    await expect(page.locator("[name=victoryConfirmed]")).toHaveCount(0);
    await page.locator("[name=sourceAtVictoryConfirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    let b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
    const p = silverVictoryPlan(source.system, target.system, {
      sourceActorUuid: source.uuid,
      targetActorUuid: target.uuid,
      targetName: target.name,
      conflictId: "seduction1",
      sourceAtVictoryConfirmed: true,
      confirmedBy: "GC",
      worldTime: 126
    });
    source.flags = { spycraft2: { silverTongueVictories: { [p.record.id]: p.record } } };
    for (const [open, box] of [
      [() => correctSilverTongueVictory(source, p.record.id), 1],
      [() => recoverSilverTongueAtMissionEnd(target), 0]
    ]) {
      await open();
      await render(page, 768, content);
      await expect(page.locator("[name=confirmed]")).toHaveCount(box);
      if (box) await page.locator("[name=confirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(768);
    }
  } finally {
    content = previous;
    game.actors = actors;
    game.user = user;
  }
});

test("Ghost Basics Hide target types and GC confirmation remain usable in the expanded Sneak dialog", async ({
  page
}) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Ghost Basics"],
      skillTotals: {
        sneak: {
          name: cfg.skills.sneak.name,
          ability: "dex",
          totals: cfg.skills.sneak.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("sneak");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("hide");
    await page.locator("[name=ghostHideTargetKind]").selectOption("both");
    await page.locator("[name=ghostHideTargetName]").fill("Security camera and living guard");
    await page.locator("[name=ghostHideConfirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("ordinary and Ghost Hide ground movement controls keep counted route and legal-action confirmations reachable", async ({
  page
}) => {
  const previous = content;
  try {
    for (const activeFeatNames of [[], ["Ghost Basics", "Ghost Mastery", "Ghost Supremacy"]]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        activeFeatNames,
        skillTotals: {
          sneak: {
            name: cfg.skills.sneak.name,
            ability: "dex",
            totals: cfg.skills.sneak.abilities.map(ability => ({ ability, total: 5 }))
          }
        }
      };
      await a.rollSkill("sneak");
      await render(page, 768, content);
      await page.locator("[name=check]").selectOption("hide");
      await page.locator("[name=hideMovement]").check();
      await page.locator("[name=hideDistanceFeet]").fill(activeFeatNames.length ? "60" : "30");
      await page.locator("[name=hideRouteConfirmed]").check();
      await page.locator("[name=hideActionConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(768);
    }
  } finally {
    content = previous;
  }
});

test("both observer-distraction dialogs keep target, grade and GC confirmation reachable", async ({ page }) => {
  const previous = content,
    actors = game.actors,
    user = game.user;
  game.user = { id: "GC", isGM: true };
  game.actors = [
    {
      type: "agent",
      isOwner: true,
      uuid: "Actor.target",
      name: "Covert target",
      system: { activeFeatNames: ["Ghost Mastery"] }
    }
  ];
  try {
    for (const key of ["notice", "search"]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        skillTotals: {
          [key]: {
            name: cfg.skills[key].name,
            ability: cfg.skills[key].abilities[0],
            totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 5 }))
          }
        }
      };
      await a.rollSkill(key);
      await render(page, 768, content);
      await page.locator("[name=check]").selectOption(key === "notice" ? "awareness" : "perception");
      await page.locator("[name=detectionDistraction]").selectOption("major");
      await page.locator("[name=detectionActorUuid]").selectOption("Actor.target");
      await expect(page.locator("[name=detectionConfirmed]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(768);
    }
  } finally {
    content = previous;
    game.actors = actors;
    game.user = user;
  }
});

test("Ghost attacker cover stays distinct from defender cover and all incoming-Defense controls remain reachable", async ({
  page
}) => {
  const previous = content,
    actors = game.actors,
    user = game.user;
  game.user = { id: "GC", isGM: true };
  const defender = {
      id: "defender",
      uuid: "Actor.defender",
      name: "Defender",
      type: "agent",
      isOwner: true,
      system: {}
    },
    ghost = {
      id: "ghost",
      uuid: "Actor.ghost",
      name: "Ghost attacker",
      type: "agent",
      isOwner: true,
      items: [],
      system: { activeFeatNames: ["Ghost Mastery", "Ghost Supremacy"] }
    };
  game.actors = [ghost, defender];
  try {
    const { checkIncomingDefense } = await import("../../module/apps/incoming-defense.mjs");
    await checkIncomingDefense(defender);
    await render(page, 768, content);
    await page.locator("[name=ghostCoverDeclared]").check();
    await page.locator("[name=ghostActorUuid]").selectOption(ghost.uuid);
    await page.locator("[name=ghostHidden]").check();
    await page.locator("[name=ghostSceneryCover]").selectOption("2");
    await page.locator("[name=ghostVisibleMaterial]").fill("24.9");
    await page.locator("[name=ghostDisturbingMovement]").fill("5");
    await expect(page.locator("[name=ghostCoverConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("(not personal)");
    await page.locator("[name=sceneryCover]").selectOption("1");
    await page.locator("[name=coupDeGraceExceptionSource]").fill("GC-confirmed ability");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
    expect(await page.locator(".spycraft2-roll-options").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(
      true
    );
  } finally {
    content = previous;
    game.actors = actors;
    game.user = user;
  }
});

test("Hide crowd and hiding-place declarations keep confirmation reachable alongside all expanded Sneak options", async ({
  page
}) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Ghost Supremacy"],
      skillTotals: {
        sneak: {
          name: cfg.skills.sneak.name,
          ability: "dex",
          totals: cfg.skills.sneak.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("sneak");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("hide");
    await page.locator("[name=hideCircumstances]").check();
    await page.locator("[name=hideAreaPeople]").fill("10");
    await page.locator("[name=hideApparentPlace]").uncheck();
    await page.locator("[name=hideLocationKnown]").check();
    await page.locator("[name=hideDistractionOpportunity]").check();
    await expect(page.locator("[name=hideCircumstancesConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("Under 10 people in a 30 ft. square uses Dex");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("Balance surface row, movement and cumulative modifiers remain reachable with all Acrobatics options expanded", async ({
  page
}) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Equilibrium Basics", "Equilibrium Mastery"],
      skillTotals: {
        acrobatics: {
          name: cfg.skills.acrobatics.name,
          ability: "dex",
          totals: cfg.skills.acrobatics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("acrobatics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("balance");
    await page.locator("[name=balanceCircumstances]").check();
    await page.locator("[name=balanceSurface]").selectOption("narrowUnder1");
    await page.locator("[name=balanceDistanceFeet]").fill("30");
    await page.locator("[name=balanceBuckled]").check();
    await page.locator("[name=balanceSlippery]").check();
    await expect(page.locator("[name=balanceConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("card gives the DC and number of checks");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("Falling distance and soft-landing declarations remain reachable with expanded Acrobatics options", async ({
  page
}) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Equilibrium Basics"],
      skillTotals: {
        acrobatics: {
          name: cfg.skills.acrobatics.name,
          ability: "dex",
          totals: cfg.skills.acrobatics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("acrobatics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("falling");
    await page.locator("[name=fallDeclared]").check();
    await page.locator("[name=fallDistanceFeet]").fill("50");
    await page.locator("[name=fallSoftSurface]").check();
    await expect(page.locator("[name=fallConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("posts impact and stress cards");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("the distinct Resist Trip response keeps opponent, adjacency and Size controls reachable", async ({ page }) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Equilibrium Mastery"],
      skillTotals: {
        acrobatics: {
          name: cfg.skills.acrobatics.name,
          ability: "dex",
          totals: cfg.skills.acrobatics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("acrobatics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("resist-trip");
    await page.locator("[name=tripOpponentName]").fill("Adjacent attacker");
    await page.locator("[name=tripAdjacent]").check();
    await page.locator("[name=tripSizeDifference]").fill("1");
    await expect(page.locator("body")).toContainText("adds its dodge bonus unless vulnerable");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("Tumble path counts, movement and route confirmation remain reachable with all Acrobatics options expanded", async ({
  page
}) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: ["Equilibrium Mastery"],
      skillTotals: {
        acrobatics: {
          name: cfg.skills.acrobatics.name,
          ability: "dex",
          totals: cfg.skills.acrobatics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("acrobatics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("tumble");
    await page.locator("[name=tumbleCircumstances]").check();
    await page.locator("[name=tumbleDistanceFeet]").fill("30");
    await page.locator("[name=tumbleAdjacentEnemySquares]").fill("2");
    await page.locator("[name=tumbleOccupiedSquares]").fill("3");
    await expect(page.locator("[name=tumbleRouteConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("foe-occupied or suppressed square");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("earned Still Standing shows a Fortitude-only attack-takedown purpose and GC confirmation", async ({ page }) => {
  const previous = content,
    locale = game.i18n;
  game.i18n = { localize: s => s };
  try {
    const a = new SpycraftActor();
    a.system = {
      classLevels: { brawler: 3 },
      classOptionSelections: [{ classId: "brawler", name: "Still Standing", level: 3 }],
      activeFeatNames: [],
      conditionContext: {}
    };
    await a.rollSave("fort", { askContext: true });
    await render(page, 768, content);
    await page.locator("[name=resistingTakedown]").check();
    await expect(page.locator("[name=takedownAttackConfirmed]")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("takedown-quality attack");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    game.i18n = locale;
  }
});

test("the on-foot Bull Rush response keeps named opponent, on-foot and Size controls reachable", async ({ page }) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: [],
      skillTotals: {
        athletics: {
          name: cfg.skills.athletics.name,
          ability: "str",
          totals: cfg.skills.athletics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("athletics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("resist-bull-rush");
    await page.locator("[name=bullRushOpponentName]").fill("Rushing opponent");
    await page.locator("[name=bullRushSizeDifference]").fill("1");
    await page.locator("[name=bullRushOnFootConfirmed]").check();
    for (const name of ["bullRushContactConfirmed", "bullRushIncomingConfirmed"])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
    await expect(page.locator("body")).toContainText("Both must be on foot");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("the reachable on-foot Bull Rush attack keeps its on-foot confirmation reachable", async ({ page }) => {
  const previous = content;
  try {
    const a = new SpycraftActor();
    a.items = [];
    a.system = {
      activeFeatNames: [],
      skillTotals: {
        athletics: {
          name: cfg.skills.athletics.name,
          ability: "str",
          totals: cfg.skills.athletics.abilities.map(ability => ({ ability, total: 5 }))
        }
      }
    };
    await a.rollSkill("athletics");
    await render(page, 768, content);
    await page.locator("[name=check]").selectOption("bull-rush");
    await page.locator("[name=bullRushAttackOpponentName]").fill("Non-threatening target");
    await page.locator("[name=bullRushAttackSizeDifference]").fill("1");
    await page.locator("[name=bullRushAttackDistanceFeet]").fill("30");
    await page.locator("[name=bullRushAttackOnFootConfirmed]").check();
    for (const name of [
      "bullRushAttackRouteConfirmed",
      "bullRushAttackContactConfirmed",
      "bullRushAttackFullActionConfirmed"
    ])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
    await expect(page.locator("body")).toContainText("its adjacency won't stop you");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
  }
});

test("all four conveyance Bull Rush profiles keep current Size, allowance and full-action controls reachable", async ({
  page
}) => {
  const previous = content;
  try {
    for (const key of ["acrobatics", "drive", "survival", "tactics"]) {
      const a = new SpycraftActor();
      a.items = [];
      a.system = {
        activeFeatNames: [],
        skillTotals: {
          [key]: {
            name: cfg.skills[key].name,
            ability: cfg.skills[key].abilities[0],
            totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 5 }))
          }
        }
      };
      await a.rollSkill(key);
      await render(page, 768, content);
      await page.locator("[name=check]").selectOption("conveyance-bull-rush");
      await page.locator("[name=focus]").fill("Standard Ground Vehicles");
      await page.locator("[name=conveyanceBullRushName]").fill("GC conveyance");
      await page.locator("[name=conveyanceBullRushTargetName]").fill("GC target");
      await page.locator("[name=conveyanceBullRushSize]").selectOption("Large");
      await page.locator("[name=conveyanceBullRushTargetSize]").selectOption("Medium");
      await page.locator("[name=conveyanceBullRushAllowanceFeet]").fill("50");
      await page.locator("[name=conveyanceBullRushDistanceFeet]").fill("50");
      await page.locator("[name=conveyanceBullRushTargetThreatening]").check();
      await page.locator("[name=conveyanceBullRushFullActionConfirmed]").check();
      for (const suffix of ["Control", "Stats", "Route", "Contact"])
        await expect(page.locator("[name=conveyanceBullRush" + suffix + "Confirmed]")).toHaveCount(0);
      await expect(page.locator("body")).toContainText("with no Armor Check Penalty");
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(768);
    }
  } finally {
    content = previous;
  }
});

test("quick ranged Aim, Brace and action controls remain unique and reachable at768px", async ({ page }) => {
  const previous = content,
    source = new SpycraftActor();
  source.items = [];
  source.system = { activeFeatNames: [], classLevels: {} };
  try {
    await source.rollAttack(
      { id: "quick-layout", name: "Quick ranged layout", type: "weapon", system: { proficiency: "rifle" } },
      { askContext: true }
    );
    const markup = content;
    await render(page, 768, markup);
    await expect(page.locator("[name=aimed]")).toHaveCount(1);
    await expect(page.locator("[name=attackAction]")).toHaveCount(1);
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("[name=aimed]").check();
    for (const name of ["braced", "stableSurface"]) {
      await expect(page.locator("[name=" + name + "]")).toHaveCount(1);
      await page.locator("[name=" + name + "]").check();
    }
    expect(await page.locator(".spycraft2-roll-options").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(
      true
    );
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const b = await page.locator("#confirm").boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
    await page.locator("#confirm").click();
  } finally {
    content = previous;
  }
});

test("targeted Resist Disarm keeps source, incoming proficiency, Size and confirmation controls usable at768px", async ({
  page
}) => {
  const { disarmResponseContent } = await import("../../module/apps/disarm-response.mjs"),
    source = {
      system: { size: "Medium", activeFeatNames: [] },
      items: [
        {
          id: "target",
          name: "Target sword",
          type: "weapon",
          system: {
            proficiency: "edged",
            sizeHands: "T/1h",
            qualities: "SUR",
            equipped: true,
            carried: true,
            quantity: 1
          }
        }
      ]
    };
  await render(page, 768, disarmResponseContent(source, "target"));
  for (const name of [
    "weaponId",
    "opponentLabel",
    "opponentWeaponSize",
    "opponentCharacterSize",
    "incomingRanged",
    "incomingProficient",
    "lineOfSightConfirmed",
    "rangeConfirmed"
  ])
    await expect(page.locator("[name=" + name + "]")).toHaveCount(1);
  await expect(page.locator("[name=confirmed]")).toHaveCount(0);
  await page.locator("[name=opponentLabel]").fill("Adjacent attacker");
  await page.locator("[name=opponentWeaponSize]").selectOption("Unarmed");
  await page.locator("[name=opponentCharacterSize]").selectOption("Medium");
  for (const name of ["incomingProficient", "lineOfSightConfirmed", "rangeConfirmed"])
    await page.locator("[name=" + name + "]").check();
  expect(await page.locator(".spycraft2-roll-options").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.locator("#confirm").scrollIntoViewIfNeeded();
  const b = await page.locator("#confirm").boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(768);
});

test("ordinary Feint and response dialogs keep eligibility, hand controls and confirmation reachable at768px", async ({
  page
}) => {
  const previous = content;
  try {
    for (const key of ["sleightOfHand", "notice"]) {
      const source = new SpycraftActor();
      source.items = [];
      source.system = {
        activeFeatNames: [],
        skillTotals: {
          [key]: {
            name: cfg.skills[key].name,
            ability: key === "notice" ? "wis" : "dex",
            totals: cfg.skills[key].abilities.map(ability => ({ ability, total: 3 }))
          }
        }
      };
      await source.rollSkill(key);
      await render(page, 768);
      await page.locator("[name=check]").selectOption(key === "notice" ? "resist-feint" : "feint");
      for (const name of ["feintOpponentName", "feintAdjacent"])
        await expect(page.locator(`[name=${name}]`)).toHaveCount(1);
      for (const name of ["feintTargetEligibleConfirmed", "feintLegalConfirmed"])
        await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
      await page.locator("[name=feintOpponentName]").fill("Adjacent QA opponent");
      for (const name of ["feintAdjacent"]) {
        await page.locator(`[name=${name}]`).scrollIntoViewIfNeeded();
        await page.locator(`[name=${name}]`).check();
      }
      await page.locator("[name=oneHanded]").scrollIntoViewIfNeeded();
      await page.locator("[name=oneHanded]").check();
      const options = page.locator(".spycraft2-roll-options");
      expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(768);
      await page.locator("#confirm").click();
    }
  } finally {
    content = previous;
  }
});

test("Cheap Shot attack and outcome controls keep target, weakness and confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = globalThis.game;
  try {
    const { rollCheapShot } = await import("../../module/apps/cheap-shot.mjs"),
      { manageCheapShots } = await import("../../module/apps/cheap-shot-effects.mjs");
    const source = {
      uuid: "Actor.attacker",
      type: "agent",
      isOwner: true,
      items: [{ id: "flail", type: "weapon", name: "Reviewed flail", system: { equipped: true } }],
      system: { activeFeatNames: [], cheapShots: [] },
      usagePeriods: { scene: "sceneA" }
    };
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [{ uuid: "Actor.target", type: "agent", name: "Opponent", isOwner: true }],
      messages: []
    };
    await rollCheapShot(source);
    await render(page, 768);
    await page.locator("[name=cheapShotTargetUuid]").selectOption("Actor.target");
    await page.locator("[name=cheapShotChoice]").selectOption("speed");
    await page.locator("[name=eligibleConfirmed]").scrollIntoViewIfNeeded();
    await page.locator("[name=eligibleConfirmed]").check();
    await expect(page.locator("[name=confirmed]")).toHaveCount(0);
    await expect(page.locator("[name=cheapShotChoice] option")).toHaveCount(7);
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
    await manageCheapShots(source);
    await render(page, 768);
    await expect(page.locator("[name=operation]")).toHaveCount(1);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const outcome = await page.locator("#confirm").boundingBox();
    expect(outcome.y + outcome.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("miss-triggered Double Twirl/Remiss control keeps source, same opponent and timing controls reachable at 768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { takeMissTrick } = await import("../../module/apps/miss-tricks.mjs"),
      source = {
        uuid: "Actor.source",
        type: "agent",
        isOwner: true,
        system: { activeFeatNames: ["Flail Basics", "Fencing Basics"] },
        mentalLeapCombatContext: () => ({
          id: "combat",
          round: 1,
          started: true,
          turn: 0,
          combatantId: "own",
          ownTurnIndex: 0
        })
      };
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [{ uuid: "Actor.target", type: "npc", name: "Same opponent", isOwner: true }],
      messages: [],
      combats: []
    };
    await takeMissTrick(source);
    await render(page, 768);
    await page.locator("[name=trick]").selectOption("remiss");
    await page.locator("[name=opponentUuid]").selectOption("Actor.target");
    await page.locator("[name=immediateConfirmed]").scrollIntoViewIfNeeded();
    await page.locator("[name=immediateConfirmed]").check();
    for (const name of ["sameTargetConfirmed", "attackLegalConfirmed", "legacySourceConfirmed"])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
    await expect(page.locator("[name=trick] option")).toHaveCount(2);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("ordinary melee Gear quick dialog offers one target and Standard Attack choice without ranged Aim/Brace controls", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const source = new SpycraftActor();
    source.uuid = "Actor.quickMelee";
    source.system = {
      activeFeatNames: [],
      proficiencyTotals: { edged: { proficient: true } },
      size: "Medium",
      classLevels: {},
      abilities: { str: { value: 12, mod: 1 }, dex: { value: 12, mod: 1 } }
    };
    source.items = [];
    const w = {
      id: "sword",
      type: "weapon",
      name: "Sword",
      system: {
        proficiency: "edged",
        equipped: true,
        carried: true,
        sizeHands: "T/1h",
        qualities: "",
        range: 0,
        error: 1,
        threat: 20
      }
    };
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [{ uuid: "Actor.actualTarget", type: "npc", name: "Observed opponent", isOwner: true }],
      combats: []
    };
    await source.rollAttack(w, { askContext: true });
    await render(page, 768);
    await expect(page.locator("[name=targetActorUuid]")).toHaveCount(1);
    await expect(page.locator("[name=attackAction]")).toHaveCount(1);
    await expect(page.locator("[name=aimed],[name=braced]")).toHaveCount(0);
    await page.locator("[name=targetActorUuid]").selectOption("Actor.actualTarget");
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("combat stance and fixed Punishing damage dialogs keep confirmation reachable at768px", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance, managePunishingDamage } = await import("../../module/apps/combat-stance.mjs"),
      source = { uuid: "Actor.stance", type: "agent", isOwner: true, system: { activeFeatNames: ["Flail Basics"] } };
    await declareCombatStance(source);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("punishing");
    for (const name of ["halfActionConfirmed"]) await page.locator(`[name=${name}]`).check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    let rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
    globalThis.game = {
      ...oldGame,
      messages: [
        {
          uuid: "ChatMessage.punishingLayout",
          flags: {
            spycraft2: {
              actorUuid: source.uuid,
              checkKind: "attack",
              resolved: true,
              successConfirmed: true,
              attackContext: {
                ranged: false,
                combatStance: {
                  version: 1,
                  stance: { version: 1, key: "punishing", id: "punishingLayout", feat: "Flail Basics" }
                }
              }
            }
          }
        }
      ],
      user: { isGM: true }
    };
    await managePunishingDamage(source);
    await render(page, 768);
    await expect(page.locator("[name=damageConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("paired Feint outcome control keeps both receipts and the opposed confirmation reachable at 768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { manageFeintOutcomes } = await import("../../module/apps/feint-outcomes.mjs");
    globalThis.game = { ...oldGame, messages: [], user: { isGM: true } };
    await manageFeintOutcomes({ uuid: "Actor.feint", isOwner: true });
    await render(page, 768);
    for (const name of ["actingMessage", "defendingMessage"])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(1);
    await page.locator("[name=opposedConfirmed]").scrollIntoViewIfNeeded();
    await page.locator("[name=opposedConfirmed]").check();
    await expect(page.locator("[name=tieResolvedConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("interrupted Feint attack review uses opponent/round labels and keeps the GC confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { reviewFeintBonuses } = await import("../../module/apps/feint-bonus.mjs");
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [{ uuid: "Actor.opponent", type: "npc", isOwner: true, name: "Recorded opponent" }]
    };
    await reviewFeintBonuses({
      uuid: "Actor.owner",
      isOwner: true,
      system: {
        feintBonuses: [
          {
            version: 1,
            sourceMessage: "ChatMessage.source",
            defenderMessage: "ChatMessage.defender",
            targetUuid: "Actor.opponent",
            combatId: "combat",
            madeRound: 3,
            dueRound: 4,
            sourceEvidence: ["a", "b"],
            usedBy: "internal-attempt",
            receiptUuid: null
          }
        ]
      }
    });
    await render(page, 768);
    await expect(page.locator("[name=attemptId] option")).toHaveText("Recorded opponent · Feint round 3");
    await page.locator("[name=confirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Side Stance entry, round-total review and capped route controls remain reachable at768px", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      { reviewStanceMovement } = await import("../../module/apps/stance-movement.mjs"),
      { checkCombatMovement } = await import("../../module/apps/combat-movement.mjs"),
      clock = { id: "combat", combatantId: "own", started: true, round: 3, turn: 0, ownTurnIndex: 0 },
      source = {
        uuid: "Actor.side",
        type: "agent",
        isOwner: true,
        system: {
          activeFeatNames: ["Fencing Basics"],
          speed: 30,
          canRun: true,
          wounds: { value: 12 },
          abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }]))
        },
        mentalLeapCombatContext: () => clock
      };
    globalThis.game = { ...oldGame, time: { worldTime: 126 } };
    await declareCombatStance(source);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("side");
    await page.locator("[name=roundMovementFeet]").fill("5");
    for (const name of ["halfActionConfirmed"]) {
      await page.locator(`[name=${name}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${name}]`).check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    let rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
    source.system.combatStance = { version: 1, key: "side", id: "side" };
    source.system.stanceRoundMovement = { version: 1, key: "combat:3", feet: 5 };
    await reviewStanceMovement(source);
    await render(page, 768);
    await page.locator("[name=roundMovementFeet]").fill("15");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
    await checkCombatMovement(source);
    await render(page, 768);
    await page.locator("[name=distanceFeet]").fill("20");
    await page.locator("[name=stanceDistanceFeet]").fill("10");
    await expect(page.locator("[name=routeConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("recorded Side Stance hit is selected in the damage dialog with combined sneak controls accessible at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { rollEvidence } = await import("../../module/rules/outcomes.mjs"),
      source = new SpycraftActor();
    source.uuid = "Actor.sideDamage";
    source.isOwner = true;
    const weapon = {
        id: "sword",
        uuid: source.uuid + ".Item.sword",
        type: "weapon",
        name: "Sword",
        system: { proficiency: "edged", damage: "1d6" }
      },
      target = { uuid: "Actor.opponent", type: "agent", isOwner: true, name: "Recorded Feint opponent", system: {} };
    source.items = [weapon];
    source.items.get = id => source.items.find(i => i.id === id);
    const stance = { version: 1, id: "oldSide", key: "side", name: "Side Stance", feat: "Fencing Basics" },
      a = {
        actorUuid: source.uuid,
        checkKind: "skill",
        resolved: true,
        successConfirmed: true,
        feint: { version: 3, combatStance: { version: 1, stance } }
      },
      b = { actorUuid: target.uuid, checkKind: "skill", resolved: true, successConfirmed: false },
      settlement = {
        sideBenefitVersion: 1,
        attackerWon: true,
        winnerUuid: source.uuid,
        defenderUuid: target.uuid,
        sourceMessage: "ChatMessage.feint",
        defenderMessage: "ChatMessage.notice",
        sourceEvidence: [rollEvidence(a), rollEvidence(b)]
      };
    a.feintSettlement = settlement;
    b.feintSettlement = settlement;
    const proof = {
        version: 1,
        stanceId: "oldSide",
        targetUuid: target.uuid,
        sourceMessages: ["ChatMessage.feint"],
        dice: 1,
        attemptId: "attack"
      },
      hit = {
        uuid: "ChatMessage.hit",
        flags: {
          spycraft2: {
            actorUuid: source.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            weaponUuid: weapon.uuid,
            weaponProficiency: "edged",
            rollCombat: { id: "combat", round: 3 },
            attackContext: { sideStance: proof, ranged: false, attackAction: "standard", targetActorUuid: target.uuid }
          }
        }
      };
    source.system = {
      activeFeatNames: ["Fencing Basics"],
      sideStanceDamageUses: [],
      sideStanceFeints: [
        {
          version: 1,
          sourceMessage: "ChatMessage.feint",
          defenderMessage: "ChatMessage.notice",
          stanceId: "oldSide",
          targetUuid: target.uuid,
          sourceEvidence: settlement.sourceEvidence,
          usedBy: "attack",
          receiptUuid: hit.uuid
        }
      ]
    };
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [target],
      messages: [
        { uuid: "ChatMessage.feint", flags: { spycraft2: a } },
        { uuid: "ChatMessage.notice", flags: { spycraft2: b } },
        hit
      ]
    };
    await source.rollDamage(weapon);
    await render(page, 768);
    await expect(page.locator("[name=sideStanceSourceUuid]")).toHaveValue(hit.uuid);
    await expect(page.locator("[name=includeSneakAttack]")).toBeChecked();
    await expect(page.locator("[name=successfulStandardAttack]")).toBeChecked();
    await expect(page.locator("[name=targetCharacter]")).toBeChecked();
    await page.locator("[name=targetVulnerable]").check();
    await page.locator("[name=targetVitalsConfirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("unified Feint review distinguishes Side attack and damage reservations without exposing raw IDs at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { reviewFeintBenefits } = await import("../../module/apps/feint-review.mjs");
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      actors: [{ uuid: "Actor.opponent", type: "agent", isOwner: true, name: "Recorded opponent" }]
    };
    await reviewFeintBenefits({
      uuid: "Actor.owner",
      isOwner: true,
      system: {
        sideStanceFeints: [
          {
            version: 1,
            sourceMessage: "ChatMessage.feint",
            defenderMessage: "ChatMessage.notice",
            stanceId: "stance",
            targetUuid: "Actor.opponent",
            sourceEvidence: ["a", "b"],
            usedBy: "sideAttempt",
            receiptUuid: null
          }
        ],
        sideStanceDamageUses: [
          {
            version: 1,
            rootAttackUuid: "ChatMessage.hit",
            attackUuid: "ChatMessage.hit",
            reservationId: "damageAttempt",
            targetUuid: "Actor.opponent",
            weaponUuid: "Actor.owner.Item.sword",
            sourceEvidence: "proof",
            receiptUuid: null
          }
        ]
      }
    });
    await render(page, 768);
    await expect(page.locator("[name=attemptId] option")).toHaveCount(2);
    await expect(page.locator("[name=attemptId] option").first()).toHaveText("Side Stance attack — Recorded opponent");
    await page.locator("[name=attemptId]").selectOption("damage:damageAttempt");
    await page.locator("[name=confirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Stalking Stance exposes its combat bonus and reviewed cap controls at768px", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      source = {
        type: "agent",
        isOwner: true,
        system: { activeFeatNames: ["Garrote Basics"] },
        mentalLeapCombatContext: () => null
      };
    globalThis.game = { ...oldGame, time: { worldTime: 126 } };
    await declareCombatStance(source);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("stalking");
    await expect(page.locator("body")).toContainText("+3 to Sneak checks made while participating in started combat");
    await page.locator("[name=roundMovementFeet]").fill("15");
    for (const name of ["halfActionConfirmed"]) {
      await page.locator(`[name=${name}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${name}]`).check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Gripping Stance entry and its ranged-exit explanation remain reachable at768px", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      source = {
        type: "agent",
        isOwner: true,
        system: { activeFeatNames: ["Spear Basics"] },
        mentalLeapCombatContext: () => null
      };
    globalThis.game = { ...oldGame, time: { worldTime: 126 } };
    await declareCombatStance(source);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("gripping");
    await expect(page.locator("body")).toContainText("wield a two-handed weapon in one hand at −2 to attack");
    await expect(page.locator("[name=roundMovementFeet]")).toHaveCount(0);
    for (const name of ["halfActionConfirmed"]) {
      await page.locator(`[name=${name}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${name}]`).check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Sharpshooter incoming preview exposes a ranged source and reachable cover/Size result at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game,
    oldInput = foundry.applications.api.DialogV2.input,
    oldUI = globalThis.ui;
  let result = "";
  try {
    const { checkIncomingDefense } = await import("../../module/apps/incoming-defense.mjs"),
      weapon = { id: "gun", type: "weapon", name: "Pistol", system: { proficiency: "handgun" } },
      attacker = {
        id: "sharp",
        uuid: "Actor.sharp",
        isOwner: true,
        name: "Sharpshooter",
        system: { activeFeatNames: ["Sharpshooter Basics"] },
        items: [weapon]
      },
      target = {
        type: "agent",
        isOwner: true,
        system: {
          sizeModifier: 1,
          classLevels: {},
          defense: { total: 15, dexterity: 3 },
          abilities: { dex: { mod: 3 } }
        }
      };
    attacker.items.get = id => attacker.items.find(i => i.id === id);
    const actors = [attacker];
    actors.get = id => actors.find(a => a.id === id);
    globalThis.game = { ...oldGame, user: { isGM: true }, actors };
    globalThis.ui = {
      notifications: {
        warn: m => {
          throw Error(m);
        }
      }
    };
    foundry.applications.api.DialogV2.input = async o => {
      if (o.window.title === "Incoming attack — Defense") {
        content = o.content;
        return { ranged: true, coverAttacker: "sharp:gun", coverOpponent: true, personalCover: "2", sceneryCover: "0" };
      }
      result = o.content;
      return null;
    };
    const p = await checkIncomingDefense(target);
    expect(p.total).toBe(16);
    await render(page, 768);
    await page.locator("[name=coverAttacker]").selectOption("sharp:gun");
    await page.locator("[name=coverOpponent]").scrollIntoViewIfNeeded();
    await page.locator("[name=coverOpponent]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    let rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
    content = result;
    await render(page, 768);
    // The layout harness opens all disclosures; restore the result's initial fold for the keyboard check.
    await expect(page.locator("b[data-tooltip]").first()).toHaveAccessibleDescription(/.+/);
    await page.locator(".sc2-defense-breakdown").evaluate(element => (element.open = false));
    await page.locator(".sc2-defense-breakdown > summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("body")).toContainText("Size Defense bonus +1 becomes +0");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    rect = await page.locator("#confirm").boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
    foundry.applications.api.DialogV2.input = oldInput;
    globalThis.ui = oldUI;
  }
});

test("All-out Attack quick melee declaration keeps its bounded penalty and target visible at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.allOut";
    a.items = [];
    a.system = { activeFeatNames: ["All-out Attack"], abilities: { str: { mod: 2 } } };
    globalThis.game = { ...oldGame, actors: [] };
    await a.rollAttack({ system: { proficiency: "edged" } }, { askContext: true });
    await render(page, 768);
    await page.locator("[name=allOutPenalty]").fill("3");
    expect(await page.locator("[name=allOutPenalty]").getAttribute("max")).toBe("4");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("recorded All-Out hit is selected in the damage dialog and keeps the exact target and bonus controls reachable", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.allOutDamage";
    a.isOwner = true;
    const w = {
        id: "sword",
        uuid: a.uuid + ".Item.sword",
        type: "weapon",
        name: "Sword",
        system: { proficiency: "edged", damage: "1d6" }
      },
      target = { uuid: "Actor.opponent", type: "agent", isOwner: true, name: "Recorded target", system: {} },
      m = {
        uuid: "ChatMessage.allOut",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            weaponUuid: w.uuid,
            weaponProficiency: "edged",
            attackContext: {
              ranged: false,
              targetActorUuid: target.uuid,
              meleeTradeoff: {
                version: 1,
                source: "All-out Attack",
                weaponId: w.id,
                targetUuid: target.uuid,
                penalty: 2,
                maximum: 4,
                attackPenalty: -2,
                damageBonus: 4
              }
            }
          }
        }
      };
    a.items = [w];
    a.items.get = id => a.items.find(i => i.id === id);
    a.system = { activeFeatNames: ["All-out Attack"] };
    globalThis.game = { ...oldGame, user: { isGM: true }, actors: [target], messages: [m] };
    await a.rollDamage(w);
    await render(page, 768);
    await expect(page.locator("[name=attackDamageSourceUuid]")).toHaveValue(m.uuid);
    await expect(page.locator("[name=targetActorUuid]")).toHaveValue(target.uuid);
    await expect(page.locator("body")).toContainText("All-out Attack +4");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("All-Out miss and interrupted damage review controls keep confirmation reachable without exposing raw identifiers as labels", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { manageMeleeTradeoff } = await import("../../module/apps/melee-tradeoff-outcomes.mjs"),
      a = {
        uuid: "Actor.allOut",
        isOwner: true,
        system: {
          attackDamageUses: [
            {
              version: 1,
              rootAttackUuid: "ChatMessage.hit",
              attackUuid: "ChatMessage.hit",
              reservationId: "privateId",
              targetUuid: "Actor.target",
              weaponUuid: "Actor.allOut.Item.sword",
              sourceEvidence: "evidence",
              receiptUuid: null
            }
          ]
        }
      },
      m = {
        uuid: "ChatMessage.miss",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: false,
            attackContext: { ranged: false, meleeTradeoff: { source: "All-out Attack", penalty: 2 } },
            rollCombat: { round: 2 }
          }
        }
      };
    globalThis.game = { ...oldGame, user: { isGM: true }, messages: [m] };
    await manageMeleeTradeoff(a);
    await render(page, 768);
    await expect(page.locator("body")).toContainText("Apply flat-footed: All-out Attack miss in round 2");
    await expect(page.locator("body")).not.toContainText("privateId");
    await page.locator("[name=confirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Bullseye quick ranged declaration keeps its exact one-shot confirmation and bounded penalty reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.bullseye";
    a.items = [];
    a.system = { activeFeatNames: ["Bullseye"], abilities: { dex: { mod: 2 } } };
    globalThis.game = { ...oldGame, actors: [] };
    await a.rollAttack({ system: { proficiency: "handgun" } }, { askContext: true });
    await render(page, 768);
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("[name=bullseyePenalty]").fill("3");
    expect(await page.locator("[name=bullseyePenalty]").getAttribute("max")).toBe("4");
    await page.locator("[name=bullseyeSingleShotConfirmed]").scrollIntoViewIfNeeded();
    await page.locator("[name=bullseyeSingleShotConfirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Bullseye recorded-hit damage picker supplies its target and equal bonus at768px", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { bullseyeDamageSourceFacts } = await import("../../module/rules/bullseye.mjs"),
      a = new SpycraftActor();
    a.uuid = "Actor.bullseyeDamage";
    a.isOwner = true;
    a.type = "agent";
    const w = {
        id: "pistol",
        uuid: a.uuid + ".Item.pistol",
        type: "weapon",
        name: "Pistol",
        system: { proficiency: "handgun", weaponCategory: "servicePistol", damage: "2d6" }
      },
      target = { uuid: "Actor.opponent", type: "agent", isOwner: true, name: "Recorded opponent", system: {} },
      p = {
        version: 1,
        source: "Bullseye",
        weaponId: w.id,
        targetUuid: target.uuid,
        penalty: 2,
        maximum: 4,
        attackPenalty: -2,
        damageBonus: 2,
        attackAction: "standard",
        singleShotConfirmed: true,
        firearm: true,
        fireMode: "single",
        grip: { hands: 1 },
        weaponSource: {
          weaponId: w.id,
          sourceProficiency: "handgun",
          sourceCategory: "servicePistol",
          operatingProficiency: "handgun"
        },
        damageSource: bullseyeDamageSourceFacts({ ...w.system, name: w.name })
      },
      m = {
        uuid: "ChatMessage.bullseye",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            weaponUuid: w.uuid,
            weaponProficiency: "handgun",
            attackContext: {
              ranged: true,
              attackAction: "standard",
              fireMode: "single",
              targetActorUuid: target.uuid,
              bullseye: p
            }
          }
        }
      };
    a.items = [w];
    a.items.get = id => a.items.find(i => i.id === id);
    a.system = { activeFeatNames: ["Bullseye"], proficiencyTotals: { handgun: { proficient: true } } };
    globalThis.game = { ...oldGame, user: { isGM: true }, actors: [target], messages: [m] };
    await a.rollDamage(w);
    await render(page, 768);
    await expect(page.locator("[name=attackDamageSourceUuid]")).toHaveValue(m.uuid);
    await expect(page.locator("[name=targetActorUuid]")).toHaveValue(target.uuid);
    await expect(page.locator("body")).toContainText("Bullseye +2");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Bullseye miss outcome uses the common recorded-attack control with confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { manageMeleeTradeoff } = await import("../../module/apps/melee-tradeoff-outcomes.mjs"),
      a = { uuid: "Actor.bullseye", isOwner: true, system: {} },
      m = {
        uuid: "ChatMessage.miss",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: false,
            attackContext: {
              ranged: true,
              attackAction: "standard",
              bullseye: { source: "Bullseye", penalty: 2, singleShotConfirmed: true }
            },
            rollCombat: { round: 3 }
          }
        }
      };
    globalThis.game = { ...oldGame, user: { isGM: true }, messages: [m] };
    await manageMeleeTradeoff(a);
    await render(page, 768);
    await expect(page.locator("body")).toContainText("Apply flat-footed: Bullseye miss in round 3");
    await page.locator("[name=confirmed]").check();
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Hack full-action quick melee declaration keeps its feat-trick and named-target confirmations reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.hack";
    a.items = [];
    a.system = { activeFeatNames: ["Great Sword Basics", "All-out Attack"], abilities: { str: { mod: 2 } } };
    globalThis.game = { ...oldGame, actors: [] };
    await a.rollAttack({ system: { proficiency: "exoticEdged" } }, { askContext: true });
    await render(page, 768);
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("[name=meleeTrick]").selectOption("hack");
    for (const key of ["meleeTrickFullActionConfirmed", "meleeTrickOnlyConfirmed", "meleeTrickTargetConfirmed"]) {
      await page.locator(`[name=${key}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${key}]`).check();
    }
    await page.locator("[name=meleeTrickTargetName]").fill("Vault door");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("combined Hack and All-out hit has one selected damage source with its combined bonus at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { bullseyeDamageSourceFacts } = await import("../../module/rules/bullseye.mjs"),
      a = new SpycraftActor();
    a.uuid = "Actor.hackDamage";
    a.isOwner = true;
    a.type = "agent";
    const w = {
        id: "sword",
        uuid: a.uuid + ".Item.sword",
        type: "weapon",
        name: "Great sword",
        system: { proficiency: "exoticEdged", damage: "2d6", sizeHands: "M/2h" }
      },
      target = { uuid: "Actor.opponent", type: "agent", isOwner: true, name: "Recorded opponent", system: {} },
      p = {
        version: 1,
        key: "hack",
        source: "Hack!",
        feat: "Great Sword Basics",
        weaponId: w.id,
        targetUuid: target.uuid,
        attackBonus: 1,
        damageBonus: 4,
        threatIncrease: 1,
        attackAction: "standard",
        fullActionConfirmed: true,
        onlyFeatTrickConfirmed: true,
        grip: { hands: 2, required: 2 },
        weaponSource: {
          weaponId: w.id,
          sourceProficiency: "exoticEdged",
          sourceCategory: "",
          operatingProficiency: "exoticEdged"
        },
        damageSource: bullseyeDamageSourceFacts({ ...w.system, name: w.name })
      },
      m = {
        uuid: "ChatMessage.hack",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            weaponUuid: w.uuid,
            weaponProficiency: "exoticEdged",
            attackContext: {
              ranged: false,
              attackAction: "standard",
              meleeFeatTrick: "hack",
              meleeTrick: p,
              targetActorUuid: target.uuid,
              meleeTradeoff: {
                version: 1,
                source: "All-out Attack",
                weaponId: w.id,
                targetUuid: target.uuid,
                penalty: 2,
                damageBonus: 4
              }
            }
          }
        }
      };
    a.items = [w];
    a.items.get = id => a.items.find(i => i.id === id);
    a.system = { activeFeatNames: [], proficiencyTotals: { exoticEdged: { proficient: true } } };
    globalThis.game = { ...oldGame, user: { isGM: true }, actors: [target], messages: [m] };
    await a.rollDamage(w);
    await render(page, 768);
    await expect(page.locator("[name=attackDamageSourceUuid]")).toHaveValue(m.uuid);
    await expect(page.locator("[name=targetActorUuid]")).toHaveValue(target.uuid);
    await expect(page.locator("body")).toContainText("All-out Attack + Hack! +8");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Crush quick melee declaration offers the earned hammer trick and keeps confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.crush";
    a.items = [];
    a.system = { activeFeatNames: ["Hammer Basics", "All-out Attack"], abilities: { str: { mod: 2 } } };
    globalThis.game = { ...oldGame, actors: [] };
    await a.rollAttack({ system: { proficiency: "blunt" } }, { askContext: true });
    await render(page, 768);
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("[name=meleeTrick]").selectOption("crush");
    await expect(page.locator("[name=meleeTrick] option[value=hack]")).toHaveCount(0);
    await expect(page.locator("[name=meleeTrick]")).toContainText("Crush! — hammer, +2 attack, +5 damage");
    for (const key of ["meleeTrickFullActionConfirmed", "meleeTrickOnlyConfirmed"]) {
      await page.locator(`[name=${key}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${key}]`).check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Chop quick melee declaration offers the earned hammer trick and keeps confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.chop";
    a.items = [];
    a.system = { activeFeatNames: ["Axe Basics", "All-out Attack"], abilities: { str: { mod: 2 } } };
    globalThis.game = { ...oldGame, actors: [] };
    await a.rollAttack({ system: { proficiency: "edged" } }, { askContext: true });
    await render(page, 768);
    await page.locator("[name=attackAction]").selectOption("standard");
    await page.locator("[name=meleeTrick]").selectOption("chop");
    await expect(page.locator("[name=meleeTrick] option[value=hack]")).toHaveCount(0);
    await expect(page.locator("[name=meleeTrick]")).toContainText("Chop! — axe, +3 attack, +3 damage, takedown");
    for (const key of ["meleeTrickFullActionConfirmed", "meleeTrickOnlyConfirmed"]) {
      await page.locator(`[name=${key}]`).scrollIntoViewIfNeeded();
      await page.locator(`[name=${key}]`).check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Takedown declaration keeps applied-damage, wound-loss and GC target controls reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.takedown";
    a.type = "agent";
    a.isOwner = true;
    a.flags = {};
    const attack = {
        uuid: "ChatMessage.attack",
        flags: {
          spycraft2: {
            actorUuid: "Actor.foe",
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            effectiveTotal: 17,
            weaponQualities: "TKD",
            attackContext: { targetActorUuid: a.uuid }
          }
        }
      },
      damage = {
        uuid: "ChatMessage.damage",
        flags: {
          spycraft2: {
            actorUuid: "Actor.foe",
            checkKind: "damage",
            resolved: true,
            effectiveTotal: 6,
            weaponQualities: "TKD"
          }
        }
      };
    globalThis.game = { ...oldGame, user: { isGM: true }, actors: [], messages: [attack, damage] };
    await a.manageTakedown();
    await render(page, 768);
    await page.locator("[name=operation]").selectOption("new");
    await page.locator("[name=attackUuid]").selectOption(attack.uuid);
    await page.locator("[name=damageUuid]").selectOption(damage.uuid);
    for (const key of ["preDRDamage", "netDamage"]) await page.locator("[name=" + key + "]").fill("6");
    for (const key of ["targetConfirmed", "confirmed"]) await expect(page.locator("[name=" + key + "]")).toHaveCount(0);
    for (const key of ["woundsLost"]) {
      await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
      await page.locator("[name=" + key + "]").check();
    }
    await expect(page.locator("body")).toContainText("+10 if a wound was lost");
    await expect(page.locator("[name=attackUuid]")).not.toContainText(attack.uuid);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Takedown interrupted save and outcome reviews use readable labels with the confirm button reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.takedownReview";
    a.type = "npc";
    a.isOwner = true;
    const proof = n => ({
        version: 1,
        eventId: "event" + n,
        receiptId: "nonce" + n,
        targetUuid: a.uuid,
        damageRootUuid: "ChatMessage.damage" + n,
        sourceEvidence: ["attack", "damage"],
        dc: 16
      }),
      p = proof(1),
      q = proof(2),
      save = {
        uuid: "ChatMessage.save2",
        flags: { spycraft2: { actorUuid: a.uuid, checkKind: "save", checkId: "fort", resolved: true, takedown: q } }
      };
    a.flags = {
      spycraft2: {
        takedownEvents: [
          { version: 1, id: p.eventId, proof: p, saveUuid: null, settlement: null },
          {
            version: 1,
            id: q.eventId,
            proof: q,
            saveUuid: save.uuid,
            settlement: {
              version: 1,
              eventId: q.eventId,
              saveUuid: save.uuid,
              evidence: "saved evidence",
              succeeded: false,
              wasSprawled: false,
              operationId: "takedown-" + q.eventId,
              state: "prepared"
            }
          }
        ]
      }
    };
    globalThis.game = { ...oldGame, user: { isGM: true }, actors: [], messages: [save] };
    await a.manageTakedown();
    await render(page, 768);
    await expect(page.locator("[name=operation]")).toContainText("GC review interrupted takedown save DC 16");
    await expect(page.locator("[name=operation]")).toContainText("GC review interrupted takedown outcome DC 16");
    await expect(page.locator("[name=operation]")).not.toContainText("event1");
    await page.locator("[name=operation]").selectOption("outcome|" + save.uuid);
    await page.locator("[name=resolution]").selectOption("alreadyApplied");
    await expect(page.locator("[name=confirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("recorded takedown Fortitude context automatically states Still Standing purpose without optional unchecked purpose controls", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.type = "agent";
    a.uuid = "Actor.standingTKD";
    a.isOwner = true;
    a.items = [];
    a.flags = {};
    a.effects = [];
    a.statuses = new Set();
    a.system = {
      classLevels: { brawler: 3 },
      classOptionSelections: [{ classId: "brawler", name: "Still Standing", level: 3 }],
      activeFeatNames: [],
      conditionContext: {},
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }]))
    };
    globalThis.game = {
      ...oldGame,
      user: { isGM: true },
      i18n: { localize: String },
      messages: [],
      actors: [],
      combats: [],
      time: { worldTime: 126 }
    };
    await a.rollSave("fort", { askContext: true, takedown: { dc: 16 } });
    await render(page, 768);
    await expect(page.locator("body")).toContainText("Earned Still Standing applies automatically");
    await expect(page.locator("[name=resistingTakedown]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("earned Menacing stance entry exposes its fixed stress rule with reachable legal half-action confirmation", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      a = new SpycraftActor();
    a.type = "agent";
    a.uuid = "Actor.menacingEntry";
    a.isOwner = true;
    a.system = { activeFeatNames: ["Axe Basics"], combatStance: null };
    globalThis.game = { ...oldGame, combats: [], user: { isGM: true }, time: { worldTime: 126 } };
    await declareCombatStance(a);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("menacing");
    await expect(page.locator("body")).toContainText("adds 2 stress damage");
    await expect(page.locator("[name=roundMovementFeet]")).toHaveCount(0);
    for (const key of ["halfActionConfirmed"]) {
      await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
      await page.locator("[name=" + key + "]").check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Menacing fixed component and GC recovery labels remain readable with confirmation reachable at768px", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { manageStanceDamage } = await import("../../module/apps/stance-damage.mjs"),
      a = {
        uuid: "Actor.menacingCard",
        isOwner: true,
        flags: {
          spycraft2: {
            stanceDamageUses: [
              {
                version: 1,
                rootAttackUuid: "ChatMessage.pending",
                reservationId: "privateNonce",
                proof: {
                  version: 1,
                  actorUuid: "Actor.menacingCard",
                  rootAttackUuid: "ChatMessage.pending",
                  reservationId: "privateNonce",
                  stanceKey: "menacing",
                  amount: 2,
                  damageType: "stress",
                  sourceEvidence: "eligibility"
                },
                receiptUuid: null
              }
            ]
          }
        }
      },
      m = {
        uuid: "ChatMessage.hitMenacing",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            attackContext: {
              ranged: false,
              combatStance: { version: 1, stance: { version: 1, key: "menacing", id: "stanceM", feat: "Axe Basics" } }
            },
            rollCombat: { round: 3 }
          }
        }
      };
    globalThis.game = { ...oldGame, user: { isGM: true }, messages: [m] };
    await manageStanceDamage(a);
    await render(page, 768);
    await expect(page.locator("[name=operation]")).toContainText("Menacing Stance: melee hit 1 in round 3 — 2 stress");
    await expect(page.locator("[name=operation]")).toContainText("GC review interrupted Menacing Stance component");
    await expect(page.locator("body")).not.toContainText("privateNonce");
    await page.locator("[name=operation]").selectOption("review|privateNonce");
    await expect(page.locator("[name=damageConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("earned Driving stance exposes push, blocked damage and follow rules with own-turn entry confirmation reachable", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      a = new SpycraftActor();
    a.uuid = "Actor.drivingEntry";
    a.type = "agent";
    a.isOwner = true;
    a.system = { activeFeatNames: ["Hammer Basics"], combatStance: null };
    globalThis.game = { ...oldGame, user: { isGM: true }, combats: [] };
    await declareCombatStance(a);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("driving");
    await expect(page.locator("body")).toContainText("1d4 subdual if blocked");
    for (const name of ["halfActionConfirmed"]) {
      await page.locator("[name=" + name + "]").scrollIntoViewIfNeeded();
      await page.locator("[name=" + name + "]").check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Driving push and blocked outcome control names its opponent and keeps route confirmations reachable", async ({
  page
}) => {
  const previous = content,
    oldGame = game,
    oldFrom = globalThis.fromUuidSync;
  try {
    const { manageDrivingStance } = await import("../../module/apps/driving-stance.mjs"),
      a = { uuid: "Actor.drivingUI", isOwner: true, flags: {} },
      target = { uuid: "Actor.drivingTarget", type: "npc", name: "Driving opponent" },
      m = {
        uuid: "ChatMessage.drivingHitUI",
        flags: {
          spycraft2: {
            actorUuid: a.uuid,
            checkKind: "attack",
            resolved: true,
            successConfirmed: true,
            attackContext: {
              ranged: false,
              targetActorUuid: target.uuid,
              combatStance: {
                version: 1,
                stance: { version: 1, key: "driving", feat: "Hammer Basics", id: "drivingUI" }
              }
            },
            rollCombat: { round: 4 }
          }
        }
      };
    globalThis.fromUuidSync = id => [a, target, m].find(x => x.uuid === id);
    globalThis.game = { ...oldGame, user: { isGM: true }, messages: [m] };
    await manageDrivingStance(a);
    await render(page, 768);
    await expect(page.locator("[name=operation]")).toContainText("Driving opponent · round 4");
    await page.locator("[name=outcome]").selectOption("blocked");
    await expect(page.locator("body")).toContainText("1d4 subdual");
    for (const name of ["routeConfirmed", "outcomeConfirmed"])
      await expect(page.locator("[name=" + name + "]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
    globalThis.fromUuidSync = oldFrom;
  }
});

test("Driving interrupted GC review uses human labels and keeps recovery confirmation reachable", async ({ page }) => {
  const previous = content,
    oldGame = game;
  try {
    const { manageDrivingStance } = await import("../../module/apps/driving-stance.mjs"),
      a = {
        uuid: "Actor.drivingRecovery",
        isOwner: true,
        flags: {
          spycraft2: {
            drivingStanceUses: [
              {
                version: 1,
                id: "privateDriving",
                receiptUuid: null,
                proof: {
                  version: 1,
                  actorUuid: "Actor.drivingRecovery",
                  outcomeId: "privateDriving",
                  rootAttackUuid: "ChatMessage.original",
                  sourceEvidence: "proof",
                  outcome: "blocked",
                  pushFeet: 0,
                  followFeet: 0,
                  damagePenalty: 0,
                  damageFormula: "1d4",
                  damageType: "subdual"
                }
              }
            ]
          }
        }
      };
    globalThis.game = { ...oldGame, user: { isGM: true }, messages: [] };
    await manageDrivingStance(a);
    await render(page, 768);
    await expect(page.locator("[name=operation]")).toContainText("GC review interrupted blocked damage");
    await expect(page.locator("body")).not.toContainText("privateDriving");
    await expect(page.locator("[name=outcomeConfirmed]")).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Power entry exposes ten-foot round cap and explicit first legacy Count inclusion confirmation with reachable action controls", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { declareCombatStance } = await import("../../module/apps/combat-stance.mjs"),
      a = new SpycraftActor();
    a.uuid = "Actor.powerEntryUI";
    a.type = "agent";
    a.isOwner = true;
    a.system = { activeFeatNames: ["Great Sword Basics"], combatStance: null, abilities: { str: { value: 14 } } };
    const combat = { id: "powerCombatUI", combatants: [] },
      c = { id: "powerCombatantUI", parent: combat, actor: a, initiative: 20, flags: {} };
    combat.combatants = [c];
    globalThis.game = { ...oldGame, combats: [combat], user: { isGM: true }, time: { worldTime: 126 } };
    await declareCombatStance(a);
    await render(page, 768);
    await page.locator("[name=stance]").selectOption("power");
    await expect(page.locator("body")).toContainText("10 ft. of movement a round at most");
    await expect(page.locator("[name=powerCountConfirmed]")).toHaveCount(0);
    await page.locator("[name=roundMovementFeet]").fill("10");
    for (const key of ["halfActionConfirmed"]) {
      await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
      await page.locator("[name=" + key + "]").check();
    }
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Power Count GC inclusion review explains historical Strength and keeps numeric choice and note reachable", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { reviewPowerStanceInitiative } = await import("../../module/apps/power-stance.mjs"),
      a = {
        uuid: "Actor.powerReviewUI",
        name: "Actual Power agent",
        isOwner: true,
        system: {
          activeFeatNames: ["Great Sword Basics"],
          combatStance: { version: 1, key: "power", id: "powerUI" },
          abilities: { str: { value: 14 } },
          conditionContext: {}
        }
      },
      combat = { id: "combatPowerReview", name: "Combat" },
      c = {
        id: "actorPowerReview",
        parent: combat,
        actor: a,
        initiative: 34,
        flags: {
          spycraft2: {
            powerStanceInitiative: {
              version: 1,
              count: 34,
              includedBonus: null,
              stanceId: null,
              needsReview: true,
              reason: "Confirm the old stance bonus"
            }
          }
        }
      };
    combat.combatants = new Map([[c.id, c]]);
    const combats = [combat];
    combats.get = id => (id === combat.id ? combat : null);
    globalThis.game = { ...oldGame, user: { isGM: true }, combats };
    await reviewPowerStanceInitiative(a, combat.id, c.id);
    await render(page, 768);
    await expect(page.locator("body")).toContainText("current Count 34");
    await expect(page.locator("body")).toContainText("earlier Strength");
    await page.locator("[name=includedBonus]").fill("14");
    await page.locator("[name=resolution]").fill("Verified original Power bonus already included");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

test("Power Count review selector labels combat and Count without exposing internal document references", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const { managePowerStanceInitiative } = await import("../../module/apps/power-stance.mjs"),
      a = {
        uuid: "Actor.powerSelector",
        name: "Actual Power agent",
        type: "agent",
        isOwner: true,
        system: {
          activeFeatNames: ["Great Sword Basics"],
          combatStance: { version: 1, key: "power", id: "stance-private" },
          abilities: { str: { value: 14 } },
          conditionContext: {}
        }
      },
      combat = { id: "private-combat-id", name: "Scene combat" },
      c = {
        id: "private-combatant-id",
        actor: a,
        parent: combat,
        initiative: 34,
        flags: {
          spycraft2: {
            powerStanceInitiative: {
              version: 1,
              count: 34,
              includedBonus: null,
              needsReview: true,
              reason: "Unknown component"
            }
          }
        }
      };
    combat.combatants = [c];
    globalThis.game = { ...oldGame, combats: [combat], user: { isGM: true } };
    await managePowerStanceInitiative(a);
    await render(page, 768);
    await expect(page.locator("[name=combatant]")).toContainText("Scene combat: 34");
    await expect(page.locator("body")).not.toContainText("private-combatant-id");
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

for (const height of [768, 1000])
  test(
    "ordinary Trip attack keeps observed opponent, Size and legal half-action controls reachable at " + height + "px",
    async ({ page }) => {
      const previous = content,
        oldGame = game;
      try {
        const a = new SpycraftActor();
        a.uuid = "Actor.tripAttackLayout";
        a.type = "agent";
        a.isOwner = true;
        a.items = [];
        a.system = {
          activeFeatNames: ["Axe Basics"],
          skillTotals: { acrobatics: { name: "Acrobatics", totals: [{ ability: "dex", total: 6 }] } }
        };
        const target = {
          uuid: "Actor.tripObservedLayout",
          type: "npc",
          name: "Adjacent opponent with a long descriptive designation ".repeat(3),
          isOwner: true,
          system: { size: "Medium" }
        };
        globalThis.game = { ...oldGame, actors: [target], combats: [], user: { isGM: true } };
        await a.rollSkill("acrobatics");
        await render(page, height);
        await page.locator("[name=check]").selectOption("trip");
        await page.locator("[name=tripAttackOpponentUuid]").selectOption(target.uuid);
        await page.locator("[name=tripAttackSizeDifference]").fill("-1");
        await expect(page.locator("[name=check] option[value=trip]")).toHaveCount(1);
        await expect(page.locator("[name=check] option[value=resist-trip]")).toHaveCount(1);
        await page.locator("[name=tripAttackAdjacent]").scrollIntoViewIfNeeded();
        await page.locator("[name=tripAttackAdjacent]").check();
        await expect(page.locator("body")).toContainText("armor check penalty, error +1");
        await page.locator("#confirm").scrollIntoViewIfNeeded();
        const r = await page.locator("#confirm").boundingBox();
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.y + r.height).toBeLessThanOrEqual(height);
      } finally {
        content = previous;
        globalThis.game = oldGame;
      }
    }
  );

test("incoming Trip response keeps the defender controls alongside expanded attacking Trip controls", async ({
  page
}) => {
  const previous = content,
    oldGame = game;
  try {
    const a = new SpycraftActor();
    a.uuid = "Actor.tripResponseLayout";
    a.type = "agent";
    a.isOwner = true;
    a.items = [];
    a.system = {
      activeFeatNames: ["Great Sword Basics"],
      skillTotals: { acrobatics: { name: "Acrobatics", totals: [{ ability: "dex", total: 6 }] } }
    };
    globalThis.game = { ...oldGame, actors: [], combats: [], user: { isGM: true } };
    await a.rollSkill("acrobatics");
    await render(page, 768);
    await page.locator("[name=check]").selectOption("resist-trip");
    await expect(page.locator("[name=tripSizeDifference]")).toHaveCount(1);
    await expect(page.locator("[name=tripAttackSizeDifference]")).toHaveCount(1);
    await page.locator("[name=tripOpponentName]").fill("Incoming Trip opponent");
    await page.locator("[name=tripSizeDifference]").fill("0");
    await page.locator("[name=tripAdjacent]").scrollIntoViewIfNeeded();
    await page.locator("[name=tripAdjacent]").check();
    for (const name of ["tripAttackHalfActionConfirmed", "tripAttackParticipantsConfirmed", "tripIncomingConfirmed"])
      await expect(page.locator(`[name=${name}]`)).toHaveCount(0);
    await page.locator("#confirm").scrollIntoViewIfNeeded();
    const r = await page.locator("#confirm").boundingBox();
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  } finally {
    content = previous;
    globalThis.game = oldGame;
  }
});

for (const height of [768, 1000])
  test("recorded Trip response exposes observed attacker identity and Size at " + height + "px", async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const a = new SpycraftActor();
      a.uuid = "Actor.responseBound";
      a.type = "agent";
      a.isOwner = true;
      a.items = [];
      a.system = {
        size: "Medium",
        activeFeatNames: ["Great Sword Basics"],
        skillTotals: { acrobatics: { name: "Acrobatics", totals: [{ ability: "dex", total: 6 }] } }
      };
      const target = {
        uuid: "Actor.sameNameAttacker",
        type: "npc",
        name: "Same named adjacent attacker with a long designation ".repeat(3),
        isOwner: true,
        system: { size: "Large" }
      };
      globalThis.game = { ...oldGame, actors: [target], combats: [], user: { isGM: true } };
      await a.rollSkill("acrobatics");
      await render(page, height);
      await page.locator("[name=check]").selectOption("resist-trip");
      await page.locator("[name=tripOpponentUuid]").selectOption(target.uuid);
      await expect(page.locator("[name=tripOpponentUuid] option:checked")).toContainText("Size Large");
      await page.locator("[name=tripSizeDifference]").fill("-1");
      for (const key of ["tripAdjacent"]) {
        await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
        await page.locator("[name=" + key + "]").check();
      }
      await expect(page.locator("[name=tripAttackHalfActionConfirmed]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });

for (const height of [768, 1000])
  test("ordinary Trip settlement and GC interruption review fit at " + height + "px", async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const { manageTripOutcomes } = await import("../../module/apps/trip-outcomes.mjs"),
        a = { uuid: "Actor.tripOutcomeLayout", isOwner: true },
        target = {
          uuid: "Actor.tripOutcomeDefender",
          type: "npc",
          name: "Recorded opposing character ".repeat(8),
          isOwner: true,
          system: {}
        };
      const m = (id, uuid, p) => ({
        uuid: "ChatMessage." + id,
        flags: { spycraft2: { actorUuid: uuid, resolved: true, effectiveTotal: 18, ...p } }
      });
      globalThis.game = {
        ...oldGame,
        user: { isGM: true },
        actors: [target],
        messages: [
          m("attack", a.uuid, { tripAttack: { version: 1, combat: { round: 3 } } }),
          m("defense", target.uuid, { tripDefense: { version: 3, combat: { round: 3 } } })
        ]
      };
      await manageTripOutcomes(a);
      await render(page, height);
      await expect(page.locator("[name=actingMessage] option")).toHaveCount(1);
      await expect(page.locator("[name=defendingMessage] option")).toHaveCount(1);
      await page.locator("[name=opposedConfirmed]").check();
      await page.locator("[name=reviewResolution]").selectOption("alreadyApplied");
      await page.locator("[name=reviewConfirmed]").scrollIntoViewIfNeeded();
      await page.locator("[name=reviewConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });
for (const height of [768, 1000])
  test("critical Trip final attack and interrupted review remain reachable at " + height + "px", async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const { takeTripFinalAttack, reviewTripFinalAttack } = await import("../../module/apps/trip-final-attack.mjs"),
        target = {
          uuid: "Actor.tripCriticalOpponent",
          type: "npc",
          isOwner: true,
          name: "Critical Trip opponent ".repeat(8),
          system: { size: "Medium" }
        },
        a = {
          uuid: "Actor.tripCriticalLayout",
          type: "agent",
          isOwner: true,
          system: { activeFeatNames: [] },
          items: [{ id: "weapon", type: "weapon", name: "Owned weapon ".repeat(8), system: { equipped: true } }]
        },
        m = {
          uuid: "ChatMessage.tripCriticalLayout",
          flags: {
            spycraft2: {
              actorUuid: a.uuid,
              tripFinalUse: { id: "interrupted" },
              tripAttack: { version: 1 },
              tripSettlement: {
                state: "applied",
                criticalOpportunity: "finalAttack",
                round: 3,
                attackerUuid: a.uuid,
                defenderUuid: target.uuid
              }
            }
          }
        };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [target], messages: [m] };
      for (const kind of ["attack", "review"]) {
        if (kind === "attack") await takeTripFinalAttack(a);
        else await reviewTripFinalAttack(a);
        await render(page, height);
        await expect(page.locator("[name=sourceMessage] option")).toHaveCount(1);
        if (kind === "attack") {
          await page.locator("[name=weaponId]").selectOption("weapon");
          await page.locator("[name=immediateConfirmed]").scrollIntoViewIfNeeded();
          await page.locator("[name=immediateConfirmed]").check();
          await expect(page.locator("[name=attackLegalConfirmed]")).toHaveCount(0);
        } else {
          await page.locator("[name=confirmed]").check();
          await page.locator("[name=closeUnused]").check();
        }
        await page.locator("#confirm").scrollIntoViewIfNeeded();
        const b = await page.locator("#confirm").boundingBox();
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height).toBeLessThanOrEqual(height);
      }
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });
for (const height of [768, 1000])
  test(
    "earned counter-Trip and interrupted review keep free-action and Size confirmations reachable at " + height + "px",
    async ({ page }) => {
      const previous = content,
        oldGame = game;
      try {
        const { takeCounterTrip, reviewCounterTrip } = await import("../../module/apps/counter-trip.mjs"),
          a = { uuid: "Actor.counterLayout", type: "agent", isOwner: true, system: { size: "Medium" } },
          target = {
            uuid: "Actor.counterOriginalLayout",
            type: "npc",
            isOwner: true,
            name: "Original attacker ".repeat(10),
            system: { size: "Large" }
          },
          m = {
            uuid: "ChatMessage.counterLayout",
            flags: {
              spycraft2: {
                actorUuid: a.uuid,
                tripDefense: { version: 3 },
                tripSettlement: {
                  version: 3,
                  state: "applied",
                  criticalOpportunity: "counterTrip",
                  round: 3,
                  attackerUuid: target.uuid,
                  defenderUuid: a.uuid
                },
                tripCounterUse: { id: "interrupted" }
              }
            }
          };
        globalThis.game = { ...oldGame, user: { isGM: true }, actors: [target], messages: [m] };
        for (const kind of ["counter", "review"]) {
          if (kind === "counter") await takeCounterTrip(a);
          else await reviewCounterTrip(a);
          await render(page, height);
          await expect(page.locator("[name=sourceMessage] option")).toHaveCount(1);
          if (kind === "counter") {
            await page.locator("[name=tripAttackSizeDifference]").fill("-1");
            for (const key of ["tripAttackAdjacent", "immediateConfirmed"]) {
              await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
              await page.locator("[name=" + key + "]").check();
            }
            await expect(page.locator("body")).toContainText("It can't earn a third Trip.");
          } else {
            await page.locator("[name=confirmed]").check();
            await page.locator("[name=closeUnused]").check();
          }
          await page.locator("#confirm").scrollIntoViewIfNeeded();
          const b = await page.locator("#confirm").boundingBox();
          expect(b.y).toBeGreaterThanOrEqual(0);
          expect(b.y + b.height).toBeLessThanOrEqual(height);
        }
      } finally {
        content = previous;
        globalThis.game = oldGame;
      }
    }
  );

for (const height of [768, 1000])
  test(`Spear Charge route and completed-movement confirmations remain reachable at ${height}px`, async ({ page }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const a = new SpycraftActor();
      a.uuid = "Actor.charge";
      a.items = [];
      a.system = { activeFeatNames: ["Spear Basics", "All-out Attack"], abilities: { str: { mod: 2 } } };
      globalThis.game = { ...oldGame, actors: [] };
      await a.rollAttack({ system: { proficiency: "exoticEdged" } }, { askContext: true });
      await render(page, height);
      await page.locator("[name=attackAction]").selectOption("standard");
      await page.locator("[name=meleeTrick]").selectOption("spearCharge");
      await expect(page.locator("[name=meleeTrick]")).toContainText(
        "Spear Charge — spear, -2 attack, +3 damage, +3 threat range"
      );
      for (const [key, value] of [
        ["spearChargeDistanceFeet", "15"],
        ["spearChargeTowardFeet", "10"]
      ]) {
        await page.locator(`[name=${key}]`).scrollIntoViewIfNeeded();
        await page.locator(`[name=${key}]`).fill(value);
      }
      for (const key of [
        "meleeTrickFullActionConfirmed",
        "meleeTrickOnlyConfirmed",
        "spearChargeRouteConfirmed",
        "spearChargeMovementCompleted"
      ]) {
        await page.locator(`[name=${key}]`).scrollIntoViewIfNeeded();
        await page.locator(`[name=${key}]`).check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const r = await page.locator("#confirm").boundingBox();
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y + r.height).toBeLessThanOrEqual(height);
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });

for (const height of [768, 1000])
  test(`Whirling incoming Defense actual-attacker and GC level controls remain reachable at ${height}px`, async ({
    page
  }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const { checkIncomingDefense } = await import("../../module/apps/incoming-defense.mjs");
      const a = {
          uuid: "Actor.whirlingLayout",
          type: "agent",
          isOwner: true,
          name: "Whirling defender",
          system: {
            level: 5,
            activeFeatNames: ["Staff Basics"],
            combatStance: { version: 1, key: "whirling", id: "layoutWhirl" }
          }
        },
        enemy = {
          uuid: "Actor.whirlingEnemy",
          type: "agent",
          isOwner: true,
          name: "Observed attacker",
          system: { level: 3 }
        };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [a, enemy] };
      await checkIncomingDefense(a);
      await render(page, height);
      await page.locator("[name=flanked]").scrollIntoViewIfNeeded();
      await page.locator("[name=flanked]").check();
      await page.locator("[name=whirlingAttackerUuid]").scrollIntoViewIfNeeded();
      await page.locator("[name=whirlingAttackerUuid]").selectOption(enemy.uuid);
      await page.locator("[name=whirlingAttackerLevel]").fill("3");
      await expect(page.locator("[name=whirlingLevelConfirmed]")).toHaveCount(0);
      await expect(page.locator("body")).toContainText("not Tier-adjusted");
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const r = await page.locator("#confirm").boundingBox();
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y + r.height).toBeLessThanOrEqual(height);
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });

for (const height of [768, 1000])
  test(`Fend declaration keeps its ordinary Standard Attack and one-trick confirmation reachable at ${height}px`, async ({
    page
  }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const a = new SpycraftActor();
      a.uuid = "Actor.fendAttackLayout";
      a.items = [];
      a.system = { activeFeatNames: ["Polearm Basics"], abilities: { str: { mod: 2 } } };
      globalThis.game = { ...oldGame, actors: [] };
      await a.rollAttack({ system: { proficiency: "exoticEdged" } }, { askContext: true });
      await render(page, height);
      await page.locator("[name=attackAction]").selectOption("standard");
      await page.locator("[name=meleeTrick]").selectOption("fend");
      await expect(page.locator("[name=meleeTrick]")).toContainText("optional 5 ft move after hit or miss");
      await expect(page.locator("[name=meleeTrickFullActionConfirmed]")).not.toBeChecked();
      await page.locator("[name=meleeTrickOnlyConfirmed]").scrollIntoViewIfNeeded();
      await page.locator("[name=meleeTrickOnlyConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });
for (const height of [768, 1000])
  test(`Fend completed-movement source, total and immediate confirmations remain reachable at ${height}px`, async ({
    page
  }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const { recordFendMovement } = await import("../../module/apps/fend.mjs"),
        clock = { id: "fendCombat", combatantId: "fendParticipant", started: true, round: 1, turn: 0, ownTurnIndex: 0 },
        a = {
          uuid: "Actor.fendMoveLayout",
          type: "agent",
          isOwner: true,
          flags: {},
          system: { activeFeatNames: [] },
          mentalLeapCombatContext: () => clock
        },
        p = {
          version: 1,
          key: "fend",
          source: "Fend",
          feat: "Polearm Basics",
          weaponId: "polearm",
          attackAction: "standard",
          fullActionConfirmed: false,
          onlyFeatTrickConfirmed: true,
          attackBonus: 0,
          damageBonus: 0,
          threatIncrease: 0,
          grip: { hands: 2, required: 2 },
          timing: { version: 1, combat: clock, activeCombatantId: clock.combatantId, worldTime: null }
        },
        m = {
          id: "fendLayout",
          uuid: "ChatMessage.fendLayout",
          flags: {
            spycraft2: {
              actorUuid: a.uuid,
              checkKind: "attack",
              resolved: true,
              successConfirmed: false,
              weaponUuid: a.uuid + ".Item.polearm",
              baseFlavor: "Fend Standard Attack ".repeat(20),
              rollCombat: { id: clock.id, round: clock.round, combatantId: clock.combatantId },
              attackContext: { meleeTrick: p, meleeFeatTrick: "fend", attackAction: "standard", ranged: false }
            }
          }
        };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [a], messages: [m] };
      await recordFendMovement(a);
      await render(page, height);
      await page.locator("[name=sourceMessage]").selectOption(m.uuid);
      await page.locator("[name=totalFeet]").fill("5");
      await expect(page.locator("[name=routeConfirmed]")).toHaveCount(0);
      for (const key of ["movementCompleted", "immediateConfirmed"]) {
        await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
        await page.locator("[name=" + key + "]").check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });

for (const height of [768, 1000])
  test(`Striking adjacent-entry reaction keeps its opponent, melee weapon and confirmations reachable at ${height}px`, async ({
    page
  }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const { takeStrikingAttack } = await import("../../module/apps/striking-stance.mjs"),
        a = {
          uuid: "Actor.strikingLayout",
          type: "agent",
          isOwner: true,
          flags: {},
          system: {
            activeFeatNames: ["Polearm Basics", "All-out Attack"],
            combatStance: { version: 1, key: "striking", id: "layoutStriking", enteredAt: 0 },
            abilities: { str: { mod: 2 } }
          },
          items: [{ id: "polearm", type: "weapon", name: "Readied polearm", system: { equipped: true, carried: true } }]
        },
        opponent = {
          uuid: "Actor.strikingOpponent",
          type: "agent",
          isOwner: true,
          name: "The approaching opponent",
          system: {}
        };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [a, opponent], messages: [] };
      await takeStrikingAttack(a);
      await render(page, height);
      await page.locator("[name=reactionId]").selectOption("");
      await page.locator("[name=opponentUuid]").selectOption(opponent.uuid);
      await page.locator("[name=weaponId]").selectOption("polearm");
      await page.locator("[name=meleeTrick]").selectOption("fend");
      await page.locator("[name=meleeTrickOnlyConfirmed]").check();
      for (const key of ["alreadyInStanceConfirmed", "roundMovementConfirmed", "immediateConfirmed"]) {
        await page.locator("[name=" + key + "]").scrollIntoViewIfNeeded();
        await page.locator("[name=" + key + "]").check();
      }
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
      await expect(page.locator("body")).toContainText("shared final-attack allowance");
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });
for (const height of [768, 1000])
  test(`Striking missing-result GC review keeps its inactive-attempt and no-new-attack closure reachable at ${height}px`, async ({
    page
  }) => {
    const oldGame = globalThis.game,
      oldContent = content;
    try {
      const { reviewStrikingAttack } = await import("../../module/apps/striking-stance.mjs");
      const a = {
        uuid: "Actor.strikingReviewLayout",
        type: "agent",
        isOwner: true,
        flags: {},
        system: { activeFeatNames: [] }
      };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [a], messages: [] };
      await reviewStrikingAttack(a);
      await render(page, height);
      await page.locator("[name=confirmed]").check();
      await page.locator("[name=closeUnused]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
      await expect(page.locator("body")).toContainText("grants no attack");
    } finally {
      globalThis.game = oldGame;
      content = oldContent;
    }
  });

for (const height of [768, 1000])
  test(`Reach geometry keeps explicit adjacency accessible at ${height}px`, async ({ page }) => {
    const previous = content;
    try {
      const { reachContextContent } = await import("../../module/apps/reach.mjs");
      content = '<div class="spycraft2-roll-options">' + reachContextContent() + "</div>";
      await render(page, height);
      await page.locator("[name=reachAdjacency]").selectOption("adjacent");
      await expect(page.locator("[name=reachGeometryConfirmed]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
      await expect(page.locator("body")).toContainText("measured or moved");
    } finally {
      content = previous;
    }
  });

for (const height of [768, 1000])
  test(`Thread the Needle source outcome and release geometry remain reachable at ${height}px`, async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const { manageThreadNeedle, threadNeedleSource } = await import("../../module/apps/thread-needle.mjs"),
        a = { uuid: "Actor.threadLayout", type: "agent", isOwner: true, name: "Staff user" },
        target = {
          uuid: "Actor.threadTargetLayout",
          type: "agent",
          isOwner: true,
          name: "Held target ".repeat(10)
        },
        p = {
          version: 1,
          key: "threadNeedle",
          source: "Thread the Needle",
          feat: "Staff Basics",
          weaponId: "staff",
          targetUuid: target.uuid,
          attackAction: "standard",
          fullActionConfirmed: false,
          onlyFeatTrickConfirmed: true,
          attackBonus: 0,
          damageBonus: 0,
          threatIncrease: 0,
          grip: { hands: 2, required: 2, attackPenalty: 0 }
        },
        m = {
          id: "threadLayoutHit",
          uuid: "ChatMessage.threadLayoutHit",
          flags: {
            spycraft2: {
              actorUuid: a.uuid,
              checkKind: "attack",
              weaponUuid: a.uuid + ".Item.staff",
              resolved: true,
              successConfirmed: true,
              rawTotal: 15,
              effectiveTotal: 15,
              naturalDie: 12,
              rollData: { total: 3 },
              attackContext: {
                meleeTrick: p,
                meleeFeatTrick: p.key,
                targetActorUuid: target.uuid,
                attackAction: "standard",
                ranged: false
              }
            }
          }
        };
      globalThis.game = { ...oldGame, user: { isGM: true }, actors: [a, target], messages: [m] };
      m.flags.spycraft2.threadNeedleHold = {
        version: 1,
        state: "active",
        operationId: "layoutHold",
        effectId: "heldLayout",
        proof: threadNeedleSource(a, m).proof
      };
      await manageThreadNeedle(a);
      await render(page, height);
      await expect(page.locator("[name=sourceMessage] option")).toHaveCount(1);
      await expect(page.locator("[name=sourceMessage] option")).toContainText("active");
      await page.locator("[name=operation]").selectOption("escape");
      await page.locator("[name=escapeMessage]").fill("ChatMessage.actualEscape");
      await expect(page.locator("body")).toContainText("take the Standard Move");
      await page.locator("[name=operation]").selectOption("movedBeyond");
      await page.locator("[name=separationFeet]").fill("10");
      for (const key of ["holderMovedConfirmed", "confirmed"])
        await expect(page.locator("[name=" + key + "]")).toHaveCount(0);
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const b = await page.locator("#confirm").boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
      await expect(page.locator("body")).toContainText("releasing removes only it");
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });

for (const height of [720, 768])
  test(`fall height and GC timing review remain reachable at ${height}px`, async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const { trackFall, reviewFallTiming } = await import("../../module/apps/falling-time.mjs");
      const { fallingTimeRecord } = await import("../../module/rules/falling-time.mjs");
      globalThis.game = { ...oldGame, user: { id: "gc", isGM: true }, time: { worldTime: 0 } };
      const source = { uuid: "Actor.fall", type: "agent", isOwner: true, flags: {} };
      await trackFall(source);
      await render(page, height);
      await page.locator("[name=feet]").fill("1001");
      await page.locator("[name=confirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      let rect = await page.locator("#confirm").boundingBox();
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
      source.flags = {
        spycraft2: {
          activeFallId: "fall",
          fallTimelines: { fall: fallingTimeRecord({ id: "fall", actorUuid: source.uuid, feet: 1001, worldTime: 0 }) }
        }
      };
      await reviewFallTiming(source);
      await render(page, height);
      await page.locator("[name=decision]").selectOption("caught");
      await page.locator("[name=note]").fill("Caught by the confirmed ledge before impact.");
      await page.locator("[name=confirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      rect = await page.locator("#confirm").boundingBox();
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });

for (const height of [720, 768])
  test(`free origin Resource, category and confirmation controls remain reachable at ${height}px`, async ({ page }) => {
    const previous = content,
      oldGame = game;
    try {
      const { rollGearAcquisition } = await import("../../module/apps/gear-acquisition.mjs");
      const { requestSources } = await import("../../module/rules/requests.mjs");
      const system = {
        activeFeatNames: [],
        classLevels: {},
        usagePeriods: { mission: "qa" },
        actionDice: { value: 0 },
        missionCaliber: 1
      };
      system.limitedUses = requestSources(system, [
        { name: "Privileged", type: "origin", system: { originType: "talent" } }
      ]);
      const source = {
        id: "a",
        uuid: "Actor.a",
        name: "Origin character",
        type: "agent",
        isOwner: true,
        flags: {},
        system,
        actionDiceFundingSystem: system,
        usagePeriods: system.usagePeriods
      };
      globalThis.game = { ...oldGame, actors: [source] };
      await rollGearAcquisition(source);
      await render(page, height);
      await page.locator("[name=requestAbility]").selectOption("requestPrivileged");
      await page.locator("[name=originResource]").selectOption("legalImmunity");
      await page.locator("[name=originResourceConfirmed]").check();
      await page.locator("[name=pick]").selectOption("");
      await page.locator("[name=caliber]").fill("2");
      await page.locator("[name=networkConfirmed]").check();
      await page.locator("#confirm").scrollIntoViewIfNeeded();
      const rect = await page.locator("#confirm").boundingBox();
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    } finally {
      content = previous;
      globalThis.game = oldGame;
    }
  });

test("routine attack shows target, action and range while retaining every optional form value", async ({ page }) => {
  const previous = content;
  const source = new SpycraftActor();
  source.items = [];
  source.system = { activeFeatNames: [], classLevels: {} };
  try {
    await source.rollAttack(
      { id: "compact", type: "weapon", name: "Test pistol", system: { proficiency: "handgun", range: 25 } },
      { askContext: true }
    );
    await render(page, 768, content);
    const before = await page.locator("form").evaluate(form => [...new FormData(form)].sort());
    const i18nUrl = `data:text/javascript;base64,${Buffer.from(readFileSync(new URL("../../module/i18n.mjs", import.meta.url), "utf8")).toString("base64")}`;
    const uxSource = readFileSync(new URL("../../module/apps/attack-dialog-ux.mjs", import.meta.url), "utf8")
      .replace('"../i18n.mjs"', JSON.stringify(i18nUrl))
      .replace('"./dialog-sections.mjs"', JSON.stringify(uiModuleUrl("module/apps/dialog-sections.mjs")))
      .replace('"./resolution-guide.mjs"', JSON.stringify(uiModuleUrl("module/apps/resolution-guide.mjs")))
      .replace('"./attack-preview.mjs"', JSON.stringify(uiModuleUrl("module/apps/attack-preview.mjs")))
      .replace('"./dialog-kit.mjs"', JSON.stringify(uiModuleUrl("module/apps/dialog-kit.mjs")))
      .replace('"./hold-until-valid.mjs"', JSON.stringify(uiModuleUrl("module/apps/hold-until-valid.mjs")));
    await page.evaluate(
      async url => {
        const { enhanceAttackDialog } = await import(url);
        enhanceAttackDialog(null, { element: document.querySelector("dialog") });
        enhanceAttackDialog(null, { element: document.querySelector("dialog") });
      },
      `data:text/javascript;base64,${Buffer.from(uxSource).toString("base64")}`
    );
    expect(await page.locator("form").evaluate(form => [...new FormData(form)].sort())).toEqual(before);
    await expect(page.locator('[name="attackAction"]')).toHaveValue("standard");
    await expect(page.locator('[name="targetActorUuid"]')).toBeVisible();
    await expect(page.locator('[name="distanceFeet"]')).toBeVisible();
    await expect(page.locator('[name="aimed"]')).toBeHidden();
    await expect(page.locator(".sc2-attack-circumstances")).not.toHaveAttribute("open");
    await page.getByText("Special circumstances", { exact: true }).click();
    await page.getByText("Aim and Brace", { exact: true }).click();
    await page.locator('[name="aimed"]').check();
    await expect(page.locator(".sc2-attack-circumstances > summary")).toContainText("1 set");
    await page.locator(".sc2-attack-circumstances > summary").click();
    expect(await page.locator("form").evaluate(form => new FormData(form).get("aimed"))).toBe("on");
  } finally {
    content = previous;
  }
});
