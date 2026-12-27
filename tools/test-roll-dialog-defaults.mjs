import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rollPipeline } from "../module/rolls/index.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { skillGearPlan } from "../module/rules/skill-gear.mjs";
import { markRequiredFields, REQUIRED_BOX } from "../module/apps/required-fields.mjs";
import { trustConfirmations } from "../module/apps/dialog-theme.mjs";
import { bullRushAttackContent } from "../module/apps/bull-rush-attack.mjs";
import { bullRushDefenseContent } from "../module/apps/bull-rush.mjs";
import { conveyanceBullRushContent } from "../module/apps/conveyance-bull-rush.mjs";
import { cheapShotTrickContent, meleeTrickContent } from "../module/apps/standard-attack-context.mjs";
import { disarmResponseContent } from "../module/apps/disarm-response.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const skillState = () => ({
  activeFeatNames: [],
  skillTotals: Object.fromEntries(
    Object.values(cfg.skills).map(skill => [
      skill.key,
      {
        name: skill.name,
        ranks: 8,
        cap: 60,
        threat: 20,
        totals: skill.abilities.map(ability => ({ ability, total: 10 })),
        bonusEntries: []
      }
    ])
  )
});

/** Extract the default selected value of a <select name="..."> from rendered HTML. */
function defaultSelectValue(html, name) {
  const match = html.match(new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`));
  assert.ok(match, `expected <select name="${name}">`);
  const options = [...match[1].matchAll(/<option\b([^>]*)>/g)];
  assert.ok(options.length > 0, `expected options in <select name="${name}">`);
  const selected = options.find(opt => /\bselected\b/.test(opt[1])) ?? options[0];
  return selected[1].match(/value="([^"]*)"/)?.[1] ?? "";
}

test("skill roll dialog defaults gearStatus to unknown when no matching kit is carried so gear checks require an explicit answer (#760, Decision A)", () => {
  const priorConfig = globalThis.CONFIG;
  globalThis.CONFIG = { SPYCRAFT: cfg };
  try {
    const actor = {
      system: skillState(),
      items: [],
      limitedUseStatus: [],
      actionDiceFundingControl: () => "",
      actionDiceSurchargeControl: () => ""
    };
    const html = rollPipeline.dialog({
      dialog: "skill",
      actor,
      key: "analysis",
      choices: '<option value="appraise" selected>Appraise</option>',
      abilities: '<option value="int" selected>INT</option>',
      esc: escapeHTML,
      restraintRollSource: { sources: [] }
    });
    const defaultGear = defaultSelectValue(html, "gearStatus");
    assert.equal(defaultGear, "unknown");
    // Available and missing remain selectable so the user can confirm or report missing gear.
    assert.match(html, /<option value="available">/);
    assert.match(html, /<option value="missing">/);

    const appraise = cfg.skills.analysis.checks.find(c => c.id === "appraise");
    const firstAid = cfg.skills.medicine.checks.find(c => /Gear Only/.test(c.tags));
    assert.ok(appraise && firstAid);

    // Default unanswered state ("unknown") blocks until the player confirms gear or chooses missing.
    assert.ok(skillGearPlan(appraise, { gearStatus: defaultGear }).blockedReason);
    assert.equal(resolveSkillCheck(skillState(), "analysis", appraise, { gearStatus: defaultGear }).blocked, true);

    // Explicitly confirming "available" unblocks both Gear and Gear Only checks.
    assert.equal(resolveSkillCheck(skillState(), "analysis", appraise, { gearStatus: "available" }).blocked, false);
    assert.equal(resolveSkillCheck(skillState(), "medicine", firstAid, { gearStatus: "available" }).blocked, false);

    // Missing ordinary Gear applies -4; missing Gear Only flags automatic failure (p.101).
    assert.equal(resolveSkillCheck(skillState(), "analysis", appraise, { gearStatus: "missing" }).blocked, false);
    assert.equal(resolveSkillCheck(skillState(), "medicine", firstAid, { gearStatus: "missing" }).blocked, true);
    assert.equal(skillGearPlan(firstAid, { gearStatus: "missing" }).autoFail, true);

    // Unowned specialized sections are omitted for a typical agent (W2.4a), and wired when shown via showAll.
    assert.doesNotMatch(html, /name="nestHalfCoverConfirmed"/);
    assert.doesNotMatch(html, /name="standaloneCheckConfirmed"/);
    const fullHtml = rollPipeline.dialog({
      dialog: "skill",
      actor,
      key: "analysis",
      choices: '<option value="appraise" selected>Appraise</option>',
      abilities: '<option value="int" selected>INT</option>',
      esc: escapeHTML,
      restraintRollSource: { sources: [] },
      showAll: true
    });
    assert.match(fullHtml, /name="nestHalfCoverConfirmed"[^>]*data-sc2-required="nest=on"/);
    assert.match(fullHtml, /name="standaloneCheckConfirmed"[^>]*data-sc2-required="tenSecondSolution=on"/);
    // Modifier pill strip mount point sits in the dialog template (W2.2(b)).
    assert.match(html, /data-sc2-pill-strip/);
  } finally {
    globalThis.CONFIG = priorConfig;
  }
});

test("ranged attack and follow-up dialogs require mandatory mortar/underbarrel confirmations by default, while leaving optional and two-way choices unselected (#443)", () => {
  const actor = { system: { activeFeatNames: [] }, items: [], limitedUseStatus: [] };
  const mortarRanged = rollPipeline.dialog({
    dialog: "rangedAttack",
    actor,
    item: { system: { weaponCategory: "mortar" } },
    options: {},
    preview: { range: 100 }
  });
  assert.match(mortarRanged, /name="mortarSpaceConfirmed"[^>]*data-sc2-required/);

  const requiredUnderbarrel = rollPipeline.dialog({
    dialog: "rangedAttack",
    actor,
    item: { system: { weaponCategory: "grenadeLauncher", mountRequirement: "underbarrel" } },
    options: {},
    preview: { range: 50 }
  });
  assert.match(requiredUnderbarrel, /name="underbarrelMountConfirmed"[^>]*data-sc2-required/);

  const optionalUnderbarrel = rollPipeline.dialog({
    dialog: "rangedAttack",
    actor,
    item: { system: { weaponCategory: "grenadeLauncher", mountRequirement: "optionalUnderbarrel" } },
    options: {},
    preview: { range: 50 }
  });
  assert.doesNotMatch(optionalUnderbarrel, /name="underbarrelMountConfirmed"[^>]*data-sc2-required/);

  const mortarFollowUp = rollPipeline.dialog({
    dialog: "mortarDamage",
    actor,
    item: { system: { weaponCategory: "mortar" } }
  });
  assert.match(mortarFollowUp, /name="mortarSpaceConfirmed"[^>]*data-sc2-required/);

  const launcherFollowUp = rollPipeline.dialog({
    dialog: "launcherDamage",
    actor,
    item: { system: { weaponCategory: "grenadeLauncher", mountRequirement: "underbarrel" } }
  });
  assert.match(launcherFollowUp, /name="underbarrelMountConfirmed"[^>]*data-sc2-required/);

  // Two-way choice (tripod vs vehicle) is an intentional exception: neither is auto-selected.
  const tripodOrVehicle = rollPipeline.dialog({
    dialog: "launcherDamage",
    actor,
    item: { system: { weaponCategory: "grenadeLauncher", mountRequirement: "tripodOrVehicle" } }
  });
  assert.doesNotMatch(tripodOrVehicle, /data-sc2-required/);
});

test("markRequiredFields auto-ticks unconditional and newly active conditional required boxes, and preserves explicit unchecks (#443)", () => {
  const priorEvent = globalThis.Event;
  globalThis.Event = class {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = !!init.bubbles;
    }
  };
  try {
    const listeners = new Map();
    const doc = {
      createElement: () => ({ className: "", textContent: "", hidden: false })
    };
    const makeLabel = () => {
      const children = [];
      return {
        ownerDocument: doc,
        classes: new Set(),
        classList: {
          add(c) {
            this.owner?.classes.add(c);
          },
          toggle(c, on) {
            if (on) this.owner?.classes.add(c);
            else this.owner?.classes.delete(c);
          }
        },
        querySelector: sel =>
          sel.includes(".sc2-required-tag") ? (children.find(n => n?.className === "sc2-required-tag") ?? null) : null,
        append: (...nodes) => children.push(...nodes)
      };
    };
    const makeBox = (name, rule = "", { disabled = false, hidden = false } = {}) => {
      const label = makeLabel();
      label.classList.owner = label;
      const box = {
        name,
        type: "checkbox",
        checked: false,
        disabled,
        required: false,
        hiddenAncestor: hidden,
        dataset: { sc2Required: rule },
        dispatched: 0,
        closest: sel => (sel === "label" ? label : sel === "[hidden]" ? (box.hiddenAncestor ? {} : null) : null),
        matches: sel => sel === REQUIRED_BOX,
        hasAttribute: attr => attr === "data-sc2-required",
        dispatchEvent: () => {
          box.dispatched++;
        }
      };
      return { box, label };
    };

    const checkSelect = { name: "check", type: "select-one", value: "climb" };
    const always = makeBox("confirmed", "");
    const conditional = makeBox("bullRushAttackOnFootConfirmed", "check=bull-rush", { disabled: true, hidden: true });
    const controls = [checkSelect, always.box, conditional.box];

    const form = {
      dataset: {},
      querySelector: sel => {
        const m = sel.match(/^\[name="([^"]+)"\]$/);
        return m ? (controls.find(c => c.name === m[1]) ?? null) : null;
      },
      querySelectorAll: sel => (sel.includes("data-sc2-required") ? [always.box, conditional.box] : []),
      addEventListener: (type, fn) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      }
    };
    const root = {
      querySelector: sel => (sel === "form" ? form : null),
      querySelectorAll: sel => (sel.includes("data-sc2-required") ? [always.box, conditional.box] : [])
    };

    markRequiredFields(root);

    // Unconditional box opens ticked and required; hidden/disabled conditional box stays unticked until active.
    assert.equal(always.box.checked, true);
    assert.equal(always.box.required, true);
    assert.equal(conditional.box.checked, false);
    assert.equal(conditional.box.required, false);

    // trustConfirmations does not prematurely tick inactive data-sc2-required boxes.
    const trusted = trustConfirmations({
      querySelectorAll: () => [always.box, conditional.box],
      querySelector: () => ({ prepend() {} })
    });
    assert.equal(trusted, 0);
    assert.equal(conditional.box.checked, false);

    // Switching check to bull-rush enables and unhides the section: conditional required box auto-ticks!
    checkSelect.value = "bull-rush";
    conditional.box.disabled = false;
    conditional.box.hiddenAncestor = false;
    for (const fn of listeners.get("change") ?? []) fn();
    assert.equal(conditional.box.checked, true);
    assert.equal(conditional.box.required, true);

    // Explicitly unchecking keeps it unchecked and still required so validation blocks submission.
    conditional.box.checked = false;
    for (const fn of listeners.get("change") ?? []) fn();
    assert.equal(conditional.box.checked, false);
    assert.equal(conditional.box.required, true);
  } finally {
    globalThis.Event = priorEvent;
  }
});

test("audited action/roll dialog builders mark mandatory prerequisites required and preselect single valid choices (#443)", () => {
  const priorFoundry = globalThis.foundry,
    priorGame = globalThis.game;
  globalThis.foundry = { utils: { escapeHTML } };
  globalThis.game = {
    user: { isGM: true },
    actors: [{ uuid: "Actor.foe", type: "npc", name: "Guard", system: {}, visible: true }],
    combat: null
  };
  try {
    assert.match(
      bullRushAttackContent("athletics"),
      /name="bullRushAttackOnFootConfirmed"[^>]*data-sc2-required="check=bull-rush"/
    );
    assert.match(
      bullRushDefenseContent("athletics"),
      /name="bullRushOnFootConfirmed"[^>]*data-sc2-required="check=resist-bull-rush"/
    );
    assert.match(
      conveyanceBullRushContent("drive"),
      /name="conveyanceBullRushFullActionConfirmed"[^>]*data-sc2-required="check=conveyance-bull-rush"/
    );
    const meleeHtml = meleeTrickContent({ system: { activeFeatNames: ["Knife Basics"] } });
    assert.match(meleeHtml, /name="meleeTrickOnlyConfirmed"[^>]*data-sc2-required="meleeTrick!="/);
    const cheapShotHtml = cheapShotTrickContent({ uuid: "Actor.self", system: {} });
    assert.match(cheapShotHtml, /name="cheapShotEligibleConfirmed"[^>]*data-sc2-required="declareCheapShot=on"/);
    assert.equal(defaultSelectValue(cheapShotHtml, "cheapShotTargetUuid"), "Actor.foe");

    // Disarm response preselects the sole readied weapon and marks both range and line of sight required.
    const singleWeaponActor = {
      system: { size: "Medium" },
      items: [
        {
          id: "w1",
          type: "weapon",
          name: "9mm Pistol",
          system: {
            equipped: true,
            carried: true,
            reserve: false,
            quantity: 1,
            proficiency: "handgun",
            sizeHands: "S/1h"
          }
        }
      ]
    };
    const disarmResp = disarmResponseContent(singleWeaponActor);
    assert.equal(defaultSelectValue(disarmResp, "weaponId"), "w1");
    assert.match(disarmResp, /name="lineOfSightConfirmed"[^>]*data-sc2-required/);
    assert.match(disarmResp, /name="rangeConfirmed"[^>]*data-sc2-required/);

    // Verify Vitalize target uses data-sc2-required instead of bare HTML required on checkbox.
    const attackPrompts = readFileSync(
      new URL("../module/apps/actor-prompts/attack-rolls.mjs", import.meta.url),
      "utf8"
    );
    assert.match(attackPrompts, /name="confirmed" type="checkbox" data-sc2-required/);
  } finally {
    globalThis.foundry = priorFoundry;
    globalThis.game = priorGame;
  }
});
