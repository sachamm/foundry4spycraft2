import test from "node:test";
import assert from "node:assert/strict";

import { ActorAttackRolls } from "../module/documents/actor/attack-rolls.mjs";
import { ActorRolls } from "../module/documents/actor/rolls.mjs";
import { ROLL_DIALOG_TEMPLATES, setRollDialogTemplate } from "../module/rolls/dialog-templates.mjs";
import { createEnvironment, sourceOf } from "./lib/hbs-harness.mjs";
import { installFoundry, fakeChatMessage, fakeItem } from "./lib/fake-foundry.mjs";
import "../module/apps/actor-workflows.mjs";
import "../module/apps/actor-prompts/index.mjs";
import "../module/rolls/dialogs/attack.mjs";
import "../module/rolls/dialogs/rangedAttack.mjs";
import "../module/rolls/dialogs/damage.mjs";
import "../module/rolls/dialogs/save.mjs";
import "../module/rolls/dialogs/skill.mjs";

const TestActor = ActorAttackRolls(ActorRolls(class {}));
const { hbs } = createEnvironment();
const COMPILED_BY_PATH = Object.fromEntries(
  Object.values(ROLL_DIALOG_TEMPLATES).map(path => [path, hbs.compile(sourceOf(path))])
);

function clearAllRollDialogTemplates() {
  for (const id of Object.keys(ROLL_DIALOG_TEMPLATES)) setRollDialogTemplate(id, null);
}

function restoreAllRollDialogTemplates() {
  for (const [id, path] of Object.entries(ROLL_DIALOG_TEMPLATES)) {
    const fn = COMPILED_BY_PATH[path];
    if (fn) setRollDialogTemplate(id, fn);
  }
}

function makeQuickActor({ ranged = true } = {}) {
  const item = fakeItem({
    id: ranged ? "pistol-1" : "knife-1",
    name: ranged ? "9mm Pistol" : "Combat Knife",
    type: "weapon",
    system: {
      equipped: true,
      damage: "1d10",
      damageType: "lethal",
      proficiency: ranged ? "handgun" : "edged",
      range: ranged ? 30 : 0,
      isMelee: !ranged,
      qualities: "",
      traits: []
    }
  });
  const actor = new TestActor();
  Object.assign(actor, {
    id: "agent-882",
    uuid: "Actor.agent-882",
    name: "Agent 882",
    type: "agent",
    isOwner: true,
    items: Object.assign([item], { get: id => (id === item.id ? item : null) }),
    system: {
      abilities: {
        str: { mod: 1 },
        dex: { mod: 2 },
        con: { mod: 1 },
        int: { mod: 0 },
        wis: { mod: 0 },
        cha: { mod: 0 }
      },
      combat: { bab: 3, melee: 4, ranged: 5, defense: 14 },
      saves: { fort: { total: 3 }, ref: { total: 4 }, will: { total: 2 } },
      skills: { notice: { total: 5, ranks: 2, ability: "wis", name: "Notice" } },
      activeFeatNames: [],
      conditionContext: {},
      classOptionSelections: []
    },
    flags: { spycraft2: {} },
    statuses: new Set(),
    getFlag: (ns, key) => actor.flags?.[ns]?.[key],
    getRollData: () => ({}),
    mentalLeapCombatContext: () => ({}),
    weaponAttack: () => ({
      total: ranged ? 5 : 4,
      formula: ranged ? "1d20 + 5" : "1d20 + 4",
      threat: 20,
      error: 1,
      trained: true,
      proficiency: item.system.proficiency,
      fireAction: { action: "standard", shots: ranged ? 1 : 0 },
      feintBonus: { attackBonus: 0 },
      sideStance: { dice: 0 },
      meleeArmorPiercing: { evidence: null },
      sneak: { evidence: null },
      stance: { aimed: false, braced: false, attackAction: "standard", aimBonus: 0, braceBonus: 0, braceAction: null },
      breakdown: []
    }),
    weaponDamage: () => ({
      formula: "1d10",
      damageType: "lethal",
      proficiency: item.system.proficiency
    }),
    rollCheck: async (_formula, _data, check) => {
      const msg = fakeChatMessage({
        id: `roll-${Date.now()}-${Math.random()}`,
        flags: { spycraft2: { checkKind: check.checkKind, attackContext: check.attackContext ?? {} } }
      });
      return msg;
    }
  });
  return { actor, item };
}

test("#882: first quick ranged attack with no templates preloaded loads templates lazily and rolls without opening dialog", async () => {
  clearAllRollDialogTemplates();
  const world = installFoundry({ user: { id: "gm-1", isGM: true } });
  const loadedPaths = [];
  globalThis.foundry.applications.handlebars = {
    getTemplate: async path => {
      loadedPaths.push(path);
      return COMPILED_BY_PATH[path];
    }
  };
  try {
    const { actor, item } = makeQuickActor({ ranged: true });
    const msg = await actor.rollAttack(item, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    assert.ok(msg, "quick ranged attack should roll straight away");
    assert.equal(world.dialogs.length, 0, "must not open the attack dialog");
    assert.equal(
      world.notices.some(n => /not loaded yet/i.test(n.message)),
      false,
      "must not warn that the attack template is not loaded"
    );
    assert.ok(loadedPaths.includes(ROLL_DIALOG_TEMPLATES.attack));
    assert.ok(loadedPaths.includes(ROLL_DIALOG_TEMPLATES.rangedAttack));
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});

test("#882: first quick melee attack with no templates preloaded loads only attack template and rolls without opening dialog", async () => {
  clearAllRollDialogTemplates();
  const world = installFoundry({ user: { id: "gm-1", isGM: true } });
  const loadedPaths = [];
  globalThis.foundry.applications.handlebars = {
    getTemplate: async path => {
      loadedPaths.push(path);
      return COMPILED_BY_PATH[path];
    }
  };
  try {
    const { actor, item } = makeQuickActor({ ranged: false });
    const msg = await actor.rollAttack(item, {
      quickEntered: { situationalModifier: 0 },
      quickTargetSettled: true
    });
    assert.ok(msg, "quick melee attack should roll straight away");
    assert.equal(world.dialogs.length, 0);
    assert.deepEqual(loadedPaths, [ROLL_DIALOG_TEMPLATES.attack]);
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});

test("#882: template load failure shows a clear reason, spends nothing, and allows a later retry to succeed", async () => {
  clearAllRollDialogTemplates();
  const world = installFoundry({ user: { id: "gm-1", isGM: true } });
  let shouldFail = true;
  globalThis.foundry.applications.handlebars = {
    getTemplate: async path => {
      if (shouldFail) throw new Error("network offline");
      return COMPILED_BY_PATH[path];
    }
  };
  try {
    const { actor, item } = makeQuickActor({ ranged: true });
    let commits = 0;
    const commit = (_cost, post) => {
      commits += 1;
      return post();
    };

    const failed = await actor.rollAttack(
      item,
      { quickEntered: { situationalModifier: 0, distanceFeet: 20 }, quickTargetSettled: true },
      commit
    );
    assert.equal(failed, false);
    assert.equal(commits, 0, "load failure must not spend actions or shots");
    assert.equal(world.dialogs.length, 0);
    assert.ok(
      world.notices.some(n => /could not load|network offline/i.test(n.message)),
      "user must see a clear reason when template fails to load"
    );

    shouldFail = false;
    const retried = await actor.rollAttack(
      item,
      { quickEntered: { situationalModifier: 0, distanceFeet: 20 }, quickTargetSettled: true },
      commit
    );
    assert.ok(retried, "later retry must succeed once template loads");
    assert.equal(commits, 1);
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});

test("#882: awaiting template guards against double-click rolling twice and detects target change during load", async () => {
  clearAllRollDialogTemplates();
  const world = installFoundry({ user: { id: "gm-1", isGM: true } });
  let releaseTemplate;
  const templateGate = new Promise(resolve => {
    releaseTemplate = resolve;
  });
  globalThis.foundry.applications.handlebars = {
    getTemplate: async path => {
      await templateGate;
      return COMPILED_BY_PATH[path];
    }
  };
  try {
    const { actor, item } = makeQuickActor({ ranged: true });
    let rolls = 0;
    const origRollCheck = actor.rollCheck;
    actor.rollCheck = async (...args) => {
      rolls += 1;
      return origRollCheck(...args);
    };

    // Double-click while template load is in flight: only the first click rolls.
    const p1 = actor.rollAttack(item, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    const p2 = actor.rollAttack(item, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    releaseTemplate();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.ok(r1);
    assert.equal(r2, null, "double-click while loading template must not roll twice");
    assert.equal(rolls, 1);

    // Target changes on the map while template is loading: falls back to dialog instead of rolling stale target.
    clearAllRollDialogTemplates();
    let releaseTargetGate;
    const targetGate = new Promise(resolve => {
      releaseTargetGate = resolve;
    });
    globalThis.foundry.applications.handlebars = {
      getTemplate: async path => {
        await targetGate;
        return COMPILED_BY_PATH[path];
      }
    };
    const tokenA = { id: "tok-A", actor: { uuid: "Actor.tA" } };
    const tokenB = { id: "tok-B", actor: { uuid: "Actor.tB" } };
    globalThis.game.user.targets = new Set([tokenA]);
    const pTarget = actor.rollAttack(item, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20, targetActorUuid: "Actor.tA" }
    });
    globalThis.game.user.targets = new Set([tokenB]);
    releaseTargetGate();
    const targetRes = await pTarget;
    assert.equal(targetRes, null, "dialog opened (and returned null from fake dialog) instead of rolling stale target");
    assert.equal(rolls, 1, "must not roll against stale target");
    assert.ok(world.dialogs.length >= 1, "attack dialog must open when map target changed during load");
    assert.ok(
      world.notices.some(n => /map target changed before the quick attack rolled/i.test(n.message)),
      "post-load target change check must report the target change"
    );
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});

test("#882: quick damage and quick save work with zero roll dialog templates preloaded", async () => {
  clearAllRollDialogTemplates();
  const world = installFoundry({ user: { id: "gm-1", isGM: true } });
  globalThis.CONFIG = { SPYCRAFT: { saves: { ref: "Reflex" } } };
  try {
    const { actor, item } = makeQuickActor({ ranged: true });
    const dmg = await actor.rollDamage(item, { quick: true });
    assert.ok(dmg, "quick damage must roll without preloaded templates");
    const save = await actor.rollSave("ref", { askModifier: false, askContext: false });
    assert.ok(save, "quick save must roll without preloaded templates");
    assert.equal(world.dialogs.length, 0);
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});

test("#882: lock releases before dialog opens, allows repeat clicks while dialog is open, allows subsequent attacks with another weapon, and releases after post-load refusal", async () => {
  clearAllRollDialogTemplates();
  let releaseDialog;
  const dialogHold = new Promise(resolve => {
    releaseDialog = resolve;
  });
  let dialogOpenCount = 0;
  const world = installFoundry({
    user: { id: "gm-1", isGM: true },
    dialog: async () => {
      dialogOpenCount += 1;
      if (dialogOpenCount === 1) await dialogHold;
      return null;
    }
  });
  globalThis.foundry.applications.handlebars = {
    getTemplate: async path => COMPILED_BY_PATH[path]
  };
  try {
    const { actor, item: pistol } = makeQuickActor({ ranged: true });
    const knife = fakeItem({
      id: "knife-2",
      name: "Combat Knife",
      type: "weapon",
      system: {
        equipped: true,
        damage: "1d6",
        damageType: "lethal",
        proficiency: "edged",
        range: 0,
        isMelee: true,
        qualities: "",
        traits: []
      }
    });
    actor.items = Object.assign([pistol, knife], {
      get: id => (id === pistol.id ? pistol : id === knife.id ? knife : null)
    });

    // 1. Quick attack falls back to dialog (target changed during load); while dialog is open,
    //    a second click is NOT ignored by the template lock and reaches the dialog.
    let releaseLoad;
    const loadGate = new Promise(resolve => {
      releaseLoad = resolve;
    });
    globalThis.foundry.applications.handlebars = {
      getTemplate: async path => {
        await loadGate;
        return COMPILED_BY_PATH[path];
      }
    };
    const tokenA = { id: "tok-A", actor: { uuid: "Actor.tA" } };
    const tokenB = { id: "tok-B", actor: { uuid: "Actor.tB" } };
    globalThis.game.user.targets = new Set([tokenA]);
    const pFirst = actor.rollAttack(pistol, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20, targetActorUuid: "Actor.tA" }
    });
    globalThis.game.user.targets = new Set([tokenB]);
    releaseLoad();
    // Let the first click finish loading templates and enter the open dialog.
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(dialogOpenCount, 1, "first click should be holding the attack dialog open");

    // While the dialog is open, the template lock is already released:
    // a quick attack with another weapon rolls immediately (not ignored by the lock),
    // and a repeat click on the same attack reaches the dialog's single-instance guard cleanly.
    const rKnifeWhileDialogOpen = await actor.rollAttack(knife, {
      quickEntered: { situationalModifier: 0 },
      quickTargetSettled: true
    });
    assert.ok(rKnifeWhileDialogOpen, "quick attack with another weapon must not be blocked while a dialog is open");
    const repeatWhileOpen = await actor.rollAttack(pistol, { askContext: true });
    assert.equal(repeatWhileOpen, null, "repeat click reaches single-dialog guard without opening a duplicate dialog");
    assert.equal(dialogOpenCount, 1);
    releaseDialog();
    await pFirst;

    // 2. Subsequent quick attacks once templates are loaded work normally, including with a different weapon.
    const rPistol = await actor.rollAttack(pistol, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    assert.ok(rPistol, "subsequent pistol quick attack should roll");

    // 3. Lock is released after a post-load refusal (actor becomes unable to act during template load).
    clearAllRollDialogTemplates();
    let releaseRefuseLoad;
    const refuseGate = new Promise(resolve => {
      releaseRefuseLoad = resolve;
    });
    globalThis.foundry.applications.handlebars = {
      getTemplate: async path => {
        await refuseGate;
        return COMPILED_BY_PATH[path];
      }
    };
    const pRefused = actor.rollAttack(pistol, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    actor.statuses.add("unconscious");
    releaseRefuseLoad();
    const refused = await pRefused;
    assert.equal(refused, false, "actor becoming unable to act during template load must refuse");

    // Recover and verify the lock was released so a later quick attack succeeds.
    actor.statuses.delete("unconscious");
    const afterRecovery = await actor.rollAttack(pistol, {
      quickEntered: { situationalModifier: 0, distanceFeet: 20 },
      quickTargetSettled: true
    });
    assert.ok(afterRecovery, "quick attack must succeed after post-load refusal releases the lock");
  } finally {
    world.restore();
    restoreAllRollDialogTemplates();
  }
});
