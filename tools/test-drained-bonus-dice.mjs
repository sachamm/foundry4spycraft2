import test from "node:test";
import assert from "node:assert/strict";
import {
  unrestrictedBonusPoolStatus,
  possessedActionDice,
  bonusPoolForCheck,
  checkBonusPool,
  checkBonusBoostPlan
} from "../module/rules/bonus-pools.mjs";
import {
  favoredGearSessionPlan,
  favoredPeriodKey,
  favoredGearPoolStatus
} from "../module/rules/favored-gear-session.mjs";
import { drainedTimedBenefitRows, drainedTimedBenefitsPlan } from "../module/rules/drained-timed-benefits.mjs";

const base = () => ({
  actorUuid: "Actor.agent",
  level: 9,
  worldTime: 10,
  usagePeriods: { scene: "scene", session: "session", mission: "mission" },
  actionDice: { value: 2, die: 4 },
  bonusActionDice: {},
  bonusPoolCombats: { fight: { id: "fight", started: true, round: 1 } }
});
function pool(system, source) {
  return {
    id: "grant",
    source,
    label: source,
    unrestricted: true,
    baseDie: 4,
    baseCount: 1,
    bold: false,
    die: 4,
    granted: 1,
    remaining: 1,
    ...system.usagePeriods,
    at: 10,
    needsReview: false,
    ...(source === "strut"
      ? {
          combatId: "fight",
          combatantId: "own",
          combatRound: 1,
          messageUuid: "ChatMessage.source",
          nextHalfActionConfirmed: true
        }
      : {}),
    ...(source === "adrenalineJunkie" ? { woundEventKey: "event:original" } : {})
  };
}
const suspend = (system, choices = { drainedBenefit0: "1" }) =>
  (system.drainedBenefitPolicy = drainedTimedBenefitsPlan({ system }, { levels: 1 }, choices));

for (const source of ["masterPlan", "strut", "adrenalineJunkie", "fortunate"])
  test(`${source} retains its balance and original expiry while Drained blocks funding and possession`, () => {
    const system = base();
    system.bonusActionDice.grant = pool(system, source);
    const original = structuredClone(system.bonusActionDice);
    assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 1);
    assert.equal(possessedActionDice(system).total, 3);
    suspend(system);
    assert.match(unrestrictedBonusPoolStatus(system, "grant").reason, /suspended while Drained/);
    assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 0);
    assert.equal(possessedActionDice(system).total, 2);
    assert.deepEqual(system.bonusActionDice, original);
    system.drainedBenefitPolicy.levels = 0;
    assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 1);
    if (source === "strut") system.bonusPoolCombats.fight.started = false;
    else system.usagePeriods.scene = "next";
    assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 0);
    assert.deepEqual(drainedTimedBenefitRows({ system }), []);
    assert.deepEqual(system.bonusActionDice, original);
  });

function compulsory() {
  const system = base(),
    message = {
      uuid: "ChatMessage.check",
      flags: {
        spycraft2: {
          actorUuid: system.actorUuid,
          checkKind: "skill",
          skillKey: "athletics",
          ability: "str",
          requiredBonusPoolId: "grant",
          checkMethod: "roll"
        }
      }
    };
  system.bonusActionDice.grant = checkBonusPool(
    system,
    { source: "iKnowWhatDoing", label: "Compulsory die", die: 10, units: 1, mandatory: true },
    { id: "grant", messageUuid: message.uuid, skillKey: "athletics", ability: "str" }
  );
  system.bonusPoolChecks = { [message.uuid]: message };
  return { system, message };
}

test("the compulsory skill die stays tied to its check and validates its source even when suspended", () => {
  const { system, message } = compulsory();
  assert.equal(bonusPoolForCheck(system, "grant", message).available, 1);
  suspend(system);
  assert.equal(bonusPoolForCheck(system, "grant", message).available, 0);
  assert.equal(checkBonusBoostPlan(system, message, { bonusPoolId: "grant" }).blocked, true);
  assert.equal(possessedActionDice(system).total, 2);
  system.bonusActionDice.grant.die = 13;
  assert.throws(() => possessedActionDice(system), /recorded dice/);
  system.bonusActionDice.grant.die = 10;
  system.bonusPoolChecks = {};
  assert.throws(() => possessedActionDice(system), /missing check/);
  system.bonusPoolChecks = { [message.uuid]: message };
  system.drainedBenefitPolicy.levels = 0;
  assert.equal(bonusPoolForCheck(system, "grant", message).available, 1);
  assert.equal(system.bonusActionDice.grant.remaining, 1);
});

test("Favored Gear dice retain the original item restrictions and session history", () => {
  const system = base(),
    item = {
      id: "kit",
      uuid: "Actor.agent.Item.kit",
      name: "Field kit",
      type: "gear",
      system: { caliber: 1, possessionSource: "favoredGear", possessionApproved: true }
    };
  system.activeFeatNames = ["Favored Gear"];
  system.activeFeatSelections = [{ name: "Favored Gear" }];
  system.favoredGearSources = [item];
  const receipt = favoredGearSessionPlan(system, [item], {
    id: "original",
    actorUuid: system.actorUuid,
    missionCaliber: 2,
    careerDie: 4
  });
  system.favoredGearSessions = { [favoredPeriodKey(receipt.session)]: receipt };
  system.bonusActionDice = receipt.pools;
  const id = Object.keys(receipt.pools)[0],
    original = structuredClone(system.bonusActionDice);
  assert.equal(favoredGearPoolStatus(system, id).available, 1);
  suspend(system);
  assert.equal(favoredGearPoolStatus(system, id).available, 0);
  assert.equal(possessedActionDice(system).bonus, 0);
  assert.deepEqual(system.bonusActionDice, original);
  system.drainedBenefitPolicy.levels = 0;
  assert.equal(favoredGearPoolStatus(system, id).available, 1);
  system.activeFeatSelections = [];
  assert.equal(favoredGearPoolStatus(system, id).available, 0);
});

test("spent grants are still reviewed so a later refund cannot bypass their suspended state", () => {
  const system = base();
  system.bonusActionDice.grant = pool(system, "masterPlan");
  system.bonusActionDice.grant.remaining = 0;
  assert.equal(drainedTimedBenefitRows({ system })[0].label, "masterPlan (0 remaining)");
  suspend(system);
  system.bonusActionDice.grant.remaining = 1;
  assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 0);
  system.drainedBenefitPolicy.levels = 0;
  assert.equal(unrestrictedBonusPoolStatus(system, "grant").available, 1);
});

test("malformed grants remain review errors and independent grants keep independent choices", () => {
  const system = base();
  system.bonusActionDice.grant = pool(system, "masterPlan");
  system.bonusActionDice.second = { ...pool(system, "fortunate"), id: "second" };
  suspend(system, { drainedBenefit0: "1", drainedBenefit1: "0" });
  assert.equal(unrestrictedBonusPoolStatus(system, "second").available, 1);
  system.bonusActionDice.grant.die = 13;
  assert.equal(unrestrictedBonusPoolStatus(system, "grant").needsReview, true);
  assert.throws(() => possessedActionDice(system), /Review this bonus-die grant/);
});
