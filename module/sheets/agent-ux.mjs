/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { rememberDisclosures } from "../apps/disclosure-memory.mjs";
import { diceShortfall } from "../rules/dice-shortfall.mjs";
import { searchMatches } from "../apps/tool-search.mjs";
import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { conditionStampSpec } from "../rules/condition-stamps.mjs";
import { rulePages, withReference } from "../rules/references.mjs";
import { updateAgentLayout } from "./agent-layout.mjs";

/** Group repeated reminders without changing the engine's build validation. */
export function groupBuildTasks(tasks = []) {
  const groups = new Map();
  for (const task of tasks) {
    const key = JSON.stringify([task.tab, task.skillLevel, task.browse, task.text, task.order]);
    const entry = groups.get(key);
    // count is how many reminders were grouped; weight is how many open choices they stand for (a step badge).
    const weight = Math.max(1, Number(task.weight) || 1);
    if (entry) {
      entry.count++;
      entry.weight += weight;
      entry.error ||= !!task.error;
    } else groups.set(key, { ...task, count: 1, weight });
  }
  return [...groups.values()].map(task => ({
    ...task,
    // A reminder that knows how to speak for several at once does so; the rest are counted.
    text:
      task.count > 1 && typeof task.plural === "function"
        ? task.plural(task.count)
        : task.count > 1
          ? loc`${task.text} (${task.count} choices)`
          : task.text
  }));
}

/** Whether a reminder is a gear-source or held-weapon review rather than a character-creation build choice. */
export function isGearReviewTask(task) {
  if (!task) return false;
  if (task.category === "gear-review") return true;
  if (task.tab !== "gear" || task.browse) return false;
  if (Number(task.order) === 60 && !task.field) return false;
  return true;
}

/** A guide to outstanding work, not an invented character-completion percentage. */
export function buildSetupGuide(tasks = []) {
  const labels = {
    main: "Attributes & origins",
    classes: loc`Classes`,
    skills: loc`Skills`,
    feats: loc`Feats`,
    training: "Training",
    gear: loc`Gear`,
    bio: loc`Biography`
  };
  const ordered = groupBuildTasks(tasks).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const steps = new Map();
  let setupCount = 0;
  let gearReviewCount = 0;
  for (const task of ordered) {
    const tab = Object.hasOwn(labels, task.tab) ? task.tab : "main";
    if (!steps.has(tab)) steps.set(tab, { tab, label: labels[tab], count: 0, tasks: [] });
    const step = steps.get(tab);
    step.count += task.count;
    step.tasks.push({ ...task, tab });
    if (isGearReviewTask(task)) gearReviewCount += task.count;
    else setupCount += task.count;
  }
  // The next step is the first reminder of the earliest creation step with something waiting: the same step the
  // creation track marks as the place to start, so the two never point at different things.
  const next = ordered
    .map((task, index) => ({ task, index, step: TRACK_STEPS.findIndex(step => step.key === trackStepOf(task)) }))
    .sort((a, b) => a.step - b.step || a.index - b.index)[0]?.task;
  const nextTab = next ? (Object.hasOwn(labels, next.tab) ? next.tab : "main") : null;
  return {
    next: next ? { ...next, tab: nextTab, label: labels[nextTab] } : null,
    count: setupCount + gearReviewCount,
    setupCount,
    gearReviewCount,
    steps: [...steps.values()]
  };
}

// The order a character is built in (p.13). Each step names the pane that resolves it and where to land there.
const TRACK_STEPS = [
  { key: "attributes", tab: "main" },
  { key: "origin", tab: "main", order: 4 },
  { key: "class", tab: "classes" },
  { key: "skills", tab: "skills" },
  { key: "feats", tab: "feats" },
  { key: "interests", tab: "training", order: 52 },
  { key: "subplot", tab: "training", order: 54 },
  { key: "derived" },
  { key: "describe", tab: "bio" },
  { key: "gear", tab: "gear" }
];

function trackStepOf(task) {
  const order = Number(task.order);
  if (task.tab === "classes") return "class";
  if (task.tab === "skills") return "skills";
  if (task.tab === "feats") return "feats";
  // Weapon proficiencies (50) are chosen with the class that grants them (Table 1.3), though they live on Training.
  if (order === 50) return "class";
  if (task.tab === "training") return order === 54 ? "subplot" : "interests";
  if (task.tab === "gear") return "gear";
  if (task.tab === "bio") return "describe";
  // Talent (1), specialty (2), origin choices (4) and origin focuses (51) belong to step 2, not to attributes.
  return [1, 2, 4, 51].includes(order) ? "origin" : "attributes";
}

/**
 * The creation steps with the reminders still open at each. A step without reminders is not claimed to be
 * finished; it simply has nothing waiting. The first step with something waiting is where to start.
 */
export function buildCreationTrack(
  tasks = [],
  { firstClassMissing = null, warnings = 0, gcPending = 0, empty = {} } = {}
) {
  // A warning that waits on the GC alone (a Possession to approve) is not the player's to clear: it does not hold
  // Ready back, and the tile says what is still waited for.
  const own = Math.max(0, warnings - gcPending);
  const waiting = new Map();
  for (const task of groupBuildTasks(tasks).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const key = trackStepOf(task);
    if (!waiting.has(key)) waiting.set(key, { count: 0, first: task, fixes: 0, over: 0 });
    const open = waiting.get(key);
    open.count += task.weight ?? task.count;
    if (task.error) {
      // An error is either an overspend (the engine says by how much) or something else to put right.
      if (Number(task.over) > 0) open.over += Number(task.over);
      else open.fixes += task.count;
      open.firstError ??= task;
    }
  }
  let started = false;
  // The steps after Class have nothing to ask until a class is taken: they wait for it rather than look finished.
  const classAt = TRACK_STEPS.findIndex(step => step.key === "class"),
    // Only a missing first class holds the later steps; an open class task on a built agent (a vitality roll) does not.
    classOpen = firstClassMissing ?? waiting.has("class");
  const steps = TRACK_STEPS.map((step, index) => {
    const open = waiting.get(step.key);
    const target = open?.first ?? step;
    const start = !!open && !started;
    if (start) started = true;
    const error = !!open?.firstError;
    // "Over budget" is said only of spending; any other problem says how many things need fixing.
    const overLabel = open?.over
      ? open.fixes
        ? loc`over by ${open.over}, ${open.fixes} more to fix`
        : loc`over by ${open.over}`
      : "";
    const fixLabel = error && !open.over ? loc`${open.fixes} to fix` : "";
    const blocked = !open && classOpen && index > classAt;
    const done = !open && !blocked;
    // A step that asks for nothing (a Subplot, a description) and holds nothing yet is optional, not done.
    const optional = done && !!empty[step.key];
    return {
      key: step.key,
      number: index + 1,
      label: `SPYCRAFT.Track.${step.key}`,
      automatic: !step.tab,
      count: open?.count ?? 0,
      error,
      overLabel,
      fixLabel,
      badgeLabel: open?.over
        ? loc`Over ${open.over}`
        : open?.fixes === 1
          ? loc`1 fix`
          : open?.fixes
            ? loc`${open.fixes} fixes`
            : "",
      done: done && !optional,
      optional,
      doneKey: optional ? "SPYCRAFT.Track.Optional" : "SPYCRAFT.Track.Done",
      blocked,
      // Each step's tooltip names what it waits on, so hovering the track reads as a to-do list.
      tip: blocked
        ? loc`Best done after Class: the class sets much of what this step offers`
        : optional
          ? loc`Optional: nothing is needed here, and nothing is entered yet. Click to add it.`
          : ((open?.firstError ?? open?.first)?.text ?? ""),
      start,
      tab: target.tab ?? step.tab,
      order: target.order ?? step.order,
      // The exact control the task names (an attribute, a focus), as the rail and Next setup step use it.
      field: target.field,
      skillLevel: target.skillLevel,
      browse: target.browse
    };
  });
  const waitingCount = steps.reduce((sum, step) => sum + step.count, 0);
  // An open build warning still needs a look, so Ready waits for it as well.
  // With every step done and only warnings left, Ready becomes a press that opens them.
  return {
    steps,
    waiting: waitingCount,
    warnings,
    ready: waitingCount === 0 && !own,
    gcPending: Math.min(gcPending, warnings),
    reviewWarnings: waitingCount === 0 && !!own
  };
}

/** These flags choose shortcuts only. The action controllers still decide legality. */
export function combatToolVisibility(system = {}, stances = {}, { showAll = false, earned = {} } = {}) {
  const feats = new Set(system.activeFeatNames ?? []);
  const stanceKey = system.combatStance?.key;
  const earnedStances = Object.values(stances).filter(stance => feats.has(stance.feat));
  const tools = {
    stance: earnedStances.length > 0 || !!system.combatStance,
    movement: earnedStances.some(stance => stance.movementLimitFeet) || !!system.stanceRoundMovement,
    striking: feats.has("Polearm Basics") || system.combatStance?.key === "striking",
    missTrick: feats.has("Flail Basics") || feats.has("Fencing Basics"),
    darting: feats.has("Darting Weapon") || !!system.dartingStyle,
    followUp: feats.has("Follow-up Shot"),
    twoHit: feats.has("Two-hit Combo"),
    duelingBasics: feats.has("Dueling Basics"),
    intense: feats.has("Whip Basics"),
    snakeStrike: feats.has("Snake Strike"),
    twoWeapon: feats.has("Two-Weapon Basics") || !!system.twoWeaponStyle,
    expertise: feats.has("Combat Expertise") || !!system.combatExpertise,
    cover: feats.has("Superior Cover") || !!system.superiorCover,
    fend: feats.has("Polearm Basics"),
    threadNeedle: feats.has("Staff Basics"),
    stanceDamage: feats.has("Flail Basics") || feats.has("Axe Basics") || ["punishing", "menacing"].includes(stanceKey),
    drivingStance: feats.has("Hammer Basics") || stanceKey === "driving",
    powerStance: feats.has("Great Sword Basics") || stanceKey === "power",
    // Earned by a critical result, so shown only while one is waiting to be used.
    counterTrip: !!earned.counterTrip,
    tripFinalAttack: !!earned.tripFinalAttack,
    fortuneTeammates: !!earned.fortuneTeammates
  };
  // The GC can reveal every shortcut, for example to settle a record left by a feat the character has lost.
  if (showAll) for (const key of Object.keys(tools)) tools[key] = true;
  return {
    ...tools,
    styles:
      tools.stance ||
      tools.movement ||
      tools.darting ||
      tools.twoWeapon ||
      !!(system.intenseStanceState?.holding || system.intenseStanceState?.bonus || system.intenseStanceState?.suspended)
  };
}

/** Reveal the actual build field, including any collapsed ancestors, after navigation. */
export function focusSetupTask(element, { tab, order, field: named, skillLevel } = {}) {
  // A pane is the part of a tab that one build step works in; a tab without panes is its own pane.
  const section = element.querySelector(`[data-pane="${tab}"]`) ?? element.querySelector(`section[data-tab="${tab}"]`);
  if (!section) return;
  // A skill search left from before would hide the skill this step goes to: the list is shown whole again.
  if (tab === "skills") {
    const search = element.querySelector(".skill-search"),
      trained = element.querySelector(".trained-filter");
    if (search?.value || trained?.checked) {
      if (search) search.value = "";
      if (trained) trained.checked = false;
      search?.dispatchEvent?.(new Event("input", { bubbles: true }));
    }
  }
  const selectors = {
    main: [4, 51].includes(Number(order))
      ? '[name^="originChoice."]'
      : Number(order) === 11
        ? '[name^="system.abilityIncreases."]'
        : '[name^="system.abilities."][name$=".base"]',
    classes:
      Number(order) === 15
        ? '[data-action="rollVitality"]'
        : '[name^="choice."], [name^="classSkillChoice."], [name^="inheritedChoice."], [name^="specialistChoice."], [name^="classField."]',
    skills: '[name^="skillpts."]',
    feats: Number(order) === 42 ? '[data-action="itemEdit"]' : '[data-action="browse"][data-type="feat"]',
    training:
      {
        50: '[name^="system.proficiencies."]',
        51: '[data-action="toggleFocus"], [name="professionText"], [name="fortesText"]',
        52: '[name="system.interests"]',
        53: '[name^="contacts."][name$=".name"], [data-action="addRow"][data-list="contacts"]',
        54: '[name^="subplots."][name$=".name"], [data-action="addRow"][data-list="subplots"]'
      }[Number(order)] ?? "input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
    gear:
      Number(order) === 60
        ? '[name^="system.wealthAllocation."]'
        : Number(order) === 61
          ? '[data-action="browse"][data-type="weapon"]'
          : '[data-action="itemEdit"]'
  };
  // A reminder about one field (DEX out of range) goes to that field, not the first of its kind.
  const focusGroup = String(named ?? "").startsWith("focus:") ? String(named).slice(6) : null;
  const exact = String(named ?? "").startsWith("removeFeat:")
    ? section.querySelector(`[data-item-id="${CSS.escape(named.slice(11))}"] [data-action="itemDelete"]`)
    : named === "charismaPicks"
      ? ([...section.querySelectorAll('[name^="system.gearPickLosses."]:not([disabled])')].find(
          control => Number(control.max) > Number(control.value || 0)
        ) ?? section.querySelector('[name^="system.gearPickLosses."]:not([disabled])'))
      : focusGroup
        ? focusGroup === "profession"
          ? section.querySelector('[name="professionText"]:not([disabled])')
          : focusGroup === "generic"
            ? (section.querySelector('[name="fortesText"]:not([disabled])') ??
              section.querySelector('[name="professionText"]:not([disabled])'))
            : section.querySelector(
                `[data-action="toggleFocus"][data-skill="${CSS.escape(focusGroup)}"]:not(:checked):not([disabled])`
              )
        : String(named ?? "").startsWith("forte:")
          ? section.querySelector('[data-action="addRow"][data-list="skillFortes"]')
          : named
            ? section.querySelector(`[name="${CSS.escape(named)}"]:not([disabled])`)
            : null;
  const candidates = exact
    ? [exact]
    : [...section.querySelectorAll(selectors[tab] ?? loc`input, select, textarea, button`)].filter(
        control => !control.disabled
      );
  // An empty choice or an empty text field is where the step still needs an answer.
  // Skill points go first where they still buy a rank: a class skill with room, then any skill with room.
  const room = control => control.dataset?.full !== "true";
  let skillField = null;
  if (tab === "skills" && !exact) {
    const eligible = candidates
      .filter(room)
      .sort(
        (a, b) =>
          Number(!!b.closest?.("tr")?.classList.contains("class-at-level")) -
          Number(!!a.closest?.("tr")?.classList.contains("class-at-level"))
      );
    const level = String(skillLevel ?? element.dataset.sc2SkillLevel ?? "");
    const previous =
      element.dataset.sc2LastSkillLevel === level
        ? eligible.findIndex(control => control.name === element.dataset.sc2NextSkill)
        : -1;
    skillField = eligible[(previous + 1) % eligible.length] ?? null;
    if (skillField) {
      element.dataset.sc2LastSkillLevel = level;
      element.dataset.sc2NextSkill = skillField.name;
    }
  }
  const wealthField =
    tab === "gear" && Number(order) === 60
      ? candidates.find(control => control.name === element.dataset.sc2LastWealth)
      : null;
  const field =
    wealthField ??
    skillField ??
    candidates.find(control => control.tagName === "SELECT" && !control.value) ??
    candidates.find(
      control =>
        (control.tagName === "TEXTAREA" ||
          (control.tagName === "INPUT" && [undefined, "", "text"].includes(control.type))) &&
        !control.value
    ) ??
    candidates.find(control => control.tagName !== "INPUT" || control.type !== "checkbox" || !control.checked) ??
    candidates[0];
  if (!field) return;
  for (let parent = field.parentElement; parent && parent !== section; parent = parent.parentElement) {
    if (parent.tagName === "DETAILS") parent.open = true;
  }
  scrollWithin(field);
  field.focus({ preventScroll: true });
  // A number already in the field is selected, so typing replaces it (a 1 typed before a 0 is not 10).
  if (field.tagName === "INPUT" && ["number", "text", ""].includes(field.type ?? "")) field.select?.();
}

/** Keep current conditions visible even when the condition tools are collapsed. */
export function activeConditionLabels(system = {}) {
  const labels = new Set();
  for (const [key, value] of Object.entries(system.conditionContext ?? {})) {
    if (value === true) labels.add(key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase()));
  }
  if (system.conditionPenalties?.sickened) labels.add("Sickened");
  if (system.conditionPenalties?.entangled) labels.add("Entangled");
  if (system.conditionPenalties?.bound) labels.add("Bound");
  if (system.mentalLeapState?.exhausted) labels.add("Exhausted");
  else if (system.mentalLeapState?.fatigued) labels.add("Fatigued");
  if (system.mentalLeapState?.unconscious) labels.add("Unconscious");
  if (system.shakenState?.label) labels.add(system.shakenState.label);
  for (const entry of system.attributeCollapse?.entries ?? []) labels.add(`${entry.label}: ${entry.text}`);
  return [...labels];
}

// What each condition changes, in our own words. Only effects this system applies itself are stated.
const CONDITION_NOTES = {
  reeling: () => loc`Lose your next 2 half actions. Being unable to act does not clear flat-footedness.`,
  "flat-footed": () => loc`Caught before acting: no Dexterity or dodge bonus to Defense until you act or are hit.`,
  vulnerable: () => loc`Defense loses its Dexterity and dodge bonuses while this lasts.`,
  helpless: () => loc`Cannot defend: Defense loses its Dexterity and dodge bonuses while this lasts.`,
  shaken: () => loc`Spending action dice costs extra while Shaken; a higher grade costs more.`,
  sickened: () => loc`A penalty on your rolls while this lasts; the roll's breakdown shows it.`
};
const CONDITION_KINDS = {
  Reeling: "reeling",
  "Flat Footed": "flat-footed",
  Vulnerable: "vulnerable",
  Blinded: "vulnerable",
  Stunned: "vulnerable",
  Sprawled: "vulnerable",
  Held: "vulnerable",
  Pinned: "vulnerable",
  Helpless: "helpless",
  Unconscious: "helpless",
  Paralyzed: "helpless",
  Sleeping: "helpless",
  Bound: "helpless",
  Sickened: "sickened"
};

/**
 * The rail's condition stamps: the name as the table says it, and a tooltip with what it changes on this sheet.
 * A condition this system only records gets its name alone.
 */
export function conditionStamps(system = {}) {
  return activeConditionLabels(system).map(raw => {
    const label = raw === "Flat Footed" ? "Flat-footed" : raw;
    const kind = raw.startsWith("Shaken") ? "shaken" : CONDITION_KINDS[raw];
    const spec = conditionStampSpec(label);
    return {
      label,
      tip: withReference(
        kind
          ? CONDITION_NOTES[kind]()
          : ["Fatigued", "Exhausted"].includes(label)
            ? loc`Fatigue can reduce Strength and Dexterity; their breakdowns show which penalties apply.`
            : loc`Review its duration and effects at the table; clear the condition when it ends.`,
        rulePages("conditions", label)
      ),
      condition: spec?.id ?? null,
      clearLabel: spec ? loc`Clear ${label}` : null
    };
  });
}

const VULNERABLE_STAMP_KINDS = new Set(["flat-footed", "vulnerable", "helpless"]);

function stampKind(label) {
  if (!label) return null;
  if (label.startsWith("Shaken")) return "shaken";
  const normalized = label === "Flat-footed" ? "Flat Footed" : label;
  return CONDITION_KINDS[normalized] ?? CONDITION_KINDS[label] ?? null;
}

/**
 * Plain-English summary of Defense bonuses an NPC actually lost while vulnerable.
 * Returns an empty string when nothing was lost so the sheet shows nothing.
 */
export function npcDefenseLossText(system = {}) {
  if (!system?.defenseConditions?.vulnerable) return "";
  const dexLost = Math.max(0, Number(system.defenseConditions?.dexterityLost ?? 0));
  const dodgeLost = Math.max(0, Number(system.defense?.dodgeLost ?? system.defenseConditions?.dodgeLost ?? 0));
  if (dexLost > 0 && dodgeLost > 0) return loc`Lost +${dexLost} Dexterity and +${dodgeLost} dodge to Defense.`;
  if (dexLost > 0) return loc`Lost +${dexLost} Dexterity to Defense.`;
  if (dodgeLost > 0) return loc`Lost +${dodgeLost} dodge to Defense.`;
  return "";
}

/**
 * Header condition stamps for an NPC sheet, carrying any lost-Defense description inside the relevant
 * vulnerability stamp's tooltip and accessible name instead of on a separate Play-mode line.
 */
export function npcConditionStamps(system = {}, statusNames = []) {
  const byKey = new Map();
  const addStamp = (rawLabel, tip = "") => {
    const label = rawLabel === "Flat Footed" ? "Flat-footed" : String(rawLabel ?? "").trim();
    if (!label) return;
    const key = label.toLowerCase();
    if (byKey.has(key)) return;
    const kind = stampKind(label);
    const resolvedTip =
      tip ||
      withReference(
        kind
          ? CONDITION_NOTES[kind]()
          : ["Fatigued", "Exhausted"].includes(label)
            ? loc`Fatigue can reduce Strength and Dexterity; their breakdowns show which penalties apply.`
            : loc`Review its duration and effects at the table; clear the condition when it ends.`,
        rulePages("conditions", label)
      );
    byKey.set(key, { label, kind, tip: resolvedTip });
  };

  for (const stamp of conditionStamps(system)) addStamp(stamp.label, stamp.tip);
  for (const name of statusNames) addStamp(name);

  const lossNote = npcDefenseLossText(system);
  let attachedLoss = false;
  const result = [...byKey.values()].map(stamp => {
    if (lossNote && VULNERABLE_STAMP_KINDS.has(stamp.kind)) {
      attachedLoss = true;
      return {
        label: stamp.label,
        tip: stamp.tip ? `${lossNote} ${stamp.tip}` : lossNote,
        ariaLabel: `${stamp.label}: ${lossNote}`
      };
    }
    return {
      label: stamp.label,
      tip: stamp.tip,
      ariaLabel: stamp.tip ? `${stamp.label}: ${stamp.tip}` : stamp.label
    };
  });

  if (lossNote && !attachedLoss) {
    const label = loc`Vulnerable`;
    const baseTip = withReference(CONDITION_NOTES.vulnerable(), rulePages("conditions", "Vulnerable"));
    result.push({
      label,
      tip: `${lossNote} ${baseTip}`,
      ariaLabel: `${label}: ${lossNote}`
    });
  }

  return result;
}

/**
 * Defense against an attack that catches the character flat-footed: positive Dexterity and dodge bonuses are lost
 * (module/rules/attributes.mjs). Uncanny Dodge keeps Dexterity at grade 1 and everything at grade 5.
 */
export function flatFootedDefense(system = {}) {
  const defense = system.defense ?? {};
  const total = Number(defense.total) || 0;
  const grade = system.uncannyDodge?.grade ?? 0;
  if (grade >= 5) return total;
  const dodgeStillCounted = Math.max(0, (defense.dodgeBonuses ?? 0) - (defense.dodgeLost ?? 0));
  const dexterity = grade < 1 ? Math.max(0, defense.dexterity ?? 0) : 0;
  return total - dodgeStillCounted - dexterity;
}

/** Effects the character has running, each as one line with when it ends, for the Play tab's strip. */
export function activeEffectLines(system = {}) {
  const lines = [];
  const until = state => loc`until your Count in round ${state.dueRound}`;
  const total = system.totalDefenseState;
  if (total?.active) lines.push(loc`Total Defense: dodge +${total.bonus}, ${until(total)}`);
  const defensive = system.fightDefensivelyState;
  if (defensive?.active)
    lines.push(
      loc`Fight Defensively: attacks and skills −${defensive.penalty}, dodge +${defensive.dodgeBonus}, ${until(defensive)}`
    );
  const expertise = system.combatExpertiseState;
  if (expertise?.active)
    lines.push(
      loc`Combat Expertise: attacks and skills −${expertise.penalty}, dodge +${expertise.dodgeBonus}, ${until(expertise)}`
    );
  const cover = system.superiorCoverState;
  if (cover?.active) lines.push(loc`Superior Cover: DR ${cover.dr}, ${until(cover)}`);
  const boost = system.actionDieDefense;
  if (boost) lines.push(loc`Action die: Defense +${boost.bonus} through round ${boost.lastRound}`);
  return lines;
}

/** Whether the Boost Defense button can be used now, and what to tell the player if not. */
export function defenseBoostState(system = {}, combat = null, combatant = false) {
  const active = system.actionDieDefense;
  if (active) return { available: true, active: loc`Defense +${active.bonus} through round ${active.lastRound}` };
  if (!combat?.started || !combatant)
    return { available: false, reason: loc`Not now: a Defense boost is declared at the start of a combat round.` };
  // Once the round's first turn has passed, or the first combatant has spent an action, the round's start is over
  // (p.62).
  const first = combat.turn === 0 ? combat.combatant : null,
    // The same reading as the turn's action budget: a record from another round counts as nothing spent.
    record = first?.flags?.spycraft2?.actions,
    spent = !!record && record.round === combat.round && Number(record.used) > 0;
  if (Number(combat.turn) > 0 || spent)
    return {
      available: false,
      reason: loc`Not now: round ${combat.round} is under way. A Defense boost is declared at the start of a round.`
    };
  // With too few dice left the boost stays open and asks before it spends (player-experience.md §7, §9.1). Measured
  // as the spend itself measures it, so a Shaken surcharge the pool cannot cover is said here too.
  const short = diceShortfall(system, { baseCost: 1 });
  if (short)
    return {
      available: true,
      roundStart: true,
      reason:
        short.left < 1
          ? loc`No action dice left: asks before spending.`
          : loc`Costs ${short.cost} action dice with the Shaken surcharge, ${short.left} left: asks before spending.`
    };
  return { available: true, roundStart: true };
}

/** Remaining setup budgets, read from the same derived state the sheet shows. */
export function setupBudgets(context) {
  const system = context.system ?? {},
    budgets = {};
  const add = (key, label, remaining) => {
    if (Number.isFinite(remaining)) budgets[key] = { label, remaining };
  };
  for (const row of system.skillPoints ?? [])
    add(`skills:${row.level}`, loc`Level ${row.level} skill points`, row.remaining);
  add("contacts", loc`Contact choices`, system.contactPicks?.remaining);
  add("proficiencies", loc`Weapon picks`, system.proficiencyPicks?.remaining);
  for (const [key, row] of Object.entries(system.focusPicks ?? {}))
    add(
      `focus:${key}`,
      {
        language: loc`Language focuses`,
        culture: loc`Culture focuses`,
        profession: loc`Profession focuses`,
        generic: loc`Flexible focuses`
      }[key] ?? loc`Focus choices`,
      row.remaining
    );
  if (system.feats?.any) {
    const remaining =
      system.feats.any.remaining +
      Object.values(system.feats.trees ?? {}).reduce(
        (sum, row) => sum + Math.max(0, row.slots - row.spent - (row.lent ?? 0)),
        0
      );
    add("feats", loc`Feat slots`, remaining);
  }
  if (Number.isFinite(system.wealth?.total) && Number.isFinite(system.wealth?.allocated))
    add("wealth", loc`Wealth points`, system.wealth.total - system.wealth.allocated);
  return budgets;
}

export function changedSetupBudgets(previous, current) {
  if (!previous) return [];
  return Object.entries(current)
    .filter(([key, row]) => previous[key] && previous[key].remaining !== row.remaining)
    .map(([, { label, remaining }]) =>
      remaining < 0
        ? loc`${label}: over by ${-remaining}.`
        : remaining === 0
          ? loc`${label}: complete, 0 left.`
          : loc`${label}: ${remaining} left.`
    );
}

/** Apply view behavior after each complete or partial sheet render. */
export function enhanceAgentSheet(element, context, state) {
  element.classList.toggle("play-mode", !context.editMode);
  element.classList.toggle("edit-mode", !!context.editMode);
  updateAgentLayout(element, context, state);
  element.dataset.sc2SkillLevel = String(context.skillLevel ?? "");
  for (const field of element.querySelectorAll("[data-sc2-build-error]")) {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-description");
    delete field.dataset.sc2BuildError;
  }
  const errors = new Map();
  const validationTasks = [
    ...(context.system?.todo ?? []),
    ...(context.system?.skillPurchaseIssues ?? [])
      .filter(issue => issue.skill)
      .map(issue => ({ error: true, skillLevel: issue.level, field: `skillpts.${issue.skill}`, text: issue.message }))
  ];
  for (const task of validationTasks) {
    if (!task.error || (task.skillLevel && task.skillLevel !== context.skillLevel)) continue;
    const fields = task.field
      ? [...element.querySelectorAll(`[name="${CSS.escape(task.field)}"]`)]
      : task.order === 9
        ? [...element.querySelectorAll('[name^="system.abilities."][name$=".base"]')]
        : [];
    for (const field of fields) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-description", task.text);
      field.dataset.sc2BuildError = "true";
      errors.set(task.text, true);
    }
  }
  const freshErrors = [...errors.keys()].filter(text => !state._validationMessages?.has(text));
  state._validationMessages = new Set(errors.keys());
  const budgets = setupBudgets(context),
    changedBudgets = changedSetupBudgets(state._setupBudgets, budgets);
  state._setupBudgets = budgets;
  const completedSteps = (context.track?.steps ?? []).filter(
    step => step.done && state._setupSteps?.[step.key] === false
  );
  state._setupSteps = Object.fromEntries((context.track?.steps ?? []).map(step => [step.key, step.done]));
  const progress = changedBudgets.length
    ? changedBudgets
    : completedSteps.map(step => loc`${game.i18n.localize(step.label)} setup complete.`);
  if (context.editMode && (freshErrors.length || progress.length))
    announce((freshErrors.length ? freshErrors : progress).slice(0, 3).join(" "));
  if (!element.dataset.sc2ColumnTab) {
    element.dataset.sc2ColumnTab = "true";
    element.addEventListener("keydown", event => {
      if (
        event.key !== "Tab" ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.defaultPrevented ||
        !element.classList.contains("edit-mode")
      )
        return;
      const table = event.target.closest?.("table.abilities, table.skills-table, table.profs");
      if (!table) return;
      const visible = control => !control.disabled && control.tabIndex >= 0 && control.getClientRects().length > 0;
      const selector = "input, select, textarea, button, a[href], [tabindex]";
      const fields = [...table.querySelectorAll(selector)].filter(
        control => control.closest("table") === table && visible(control)
      );
      const column = control =>
        /^(skillpts\.|system\.abilities\.[^.]+\.base$)/.test(control.name ?? "")
          ? -1
          : /\.misc$/.test(control.name ?? "") || control.dataset.action === "grantMisc"
            ? 100
            : (control.closest("td, th")?.cellIndex ?? 0);
      fields.sort((a, b) => column(a) - column(b));
      const at = fields.indexOf(event.target);
      if (at < 0) return;
      let next = fields[at + (event.shiftKey ? -1 : 1)];
      if (!next) {
        const outside = [...element.ownerDocument.querySelectorAll(selector)].filter(
          control =>
            !table.contains(control) &&
            visible(control) &&
            table.compareDocumentPosition(control) & (event.shiftKey ? 2 : 4)
        );
        next = event.shiftKey ? outside.at(-1) : outside[0];
      }
      if (next) {
        event.preventDefault();
        next.focus();
        // As the browser's own Tab does, a text or number box arrives with its value selected, so typing replaces it.
        if (next.matches?.('input[type="number"], input[type="text"], input:not([type])')) next.select?.();
        next.scrollIntoView({ block: "nearest" });
      }
    });
  }
  const next = element.querySelector(".sc2-next-setup button");
  if (next)
    (globalThis.requestAnimationFrame ?? (run => run()))(() => {
      const clamped = next.querySelector(".sc2-next-setup-text") ?? next;
      if (next.isConnected && clamped.scrollHeight > clamped.clientHeight)
        next.dataset.tooltip = next.textContent.trim();
    });
  state._open ??= {};
  state._forced ??= {};
  // A section that opens for something owed (a Charisma pick) opens once when it first falls due.
  rememberDisclosures(element, state._open, { forced: state._forced });
  for (const control of element.querySelectorAll(
    ".edit-only:is(input, select, textarea), .edit-only input, .edit-only select, .edit-only textarea"
  )) {
    if (!context.editMode && !control.disabled) {
      control.disabled = true;
      control.dataset.modeDisabled = "true";
    } else if (context.editMode && control.dataset.modeDisabled) {
      control.disabled = false;
      delete control.dataset.modeDisabled;
    }
  }
  pinCombatTools(element, context, state);
  filterCombatTools(element, state);
  const search = element.querySelector(".skill-search");
  const trained = element.querySelector(".trained-filter");
  // A partial render can leave these elements in place; bind them once so listeners don't pile up.
  if (search && trained && !search.dataset.sc2Filter) {
    search.dataset.sc2Filter = "true";
    search.value = state._skillSearch;
    trained.checked = state._trainedOnly;
    const count = element.querySelector(".skill-count"),
      chip = element.querySelector(".skill-filter-chip"),
      restore = element.querySelector(".skill-restore");
    const filter = () => {
      state._skillSearch = search.value;
      state._trainedOnly = trained.checked;
      const query = search.value.trim().toLocaleLowerCase();
      const rows = [...element.querySelectorAll(".skills-table tbody tr")];
      for (const row of rows)
        row.hidden =
          !row.dataset.skillName.toLocaleLowerCase().includes(query) ||
          (trained.checked && row.dataset.trained !== "true");
      const shown = rows.filter(row => !row.hidden).length,
        narrowed = skillFilterActive({ search: search.value, trainedOnly: trained.checked });
      if (count) {
        count.textContent = loc`${shown} of ${rows.length} skills`;
        count.hidden = narrowed && !!chip;
      }
      // A narrowed list says so beside the way back, so a skill out of view is never taken for a missing one.
      if (chip) {
        chip.hidden = !narrowed;
        const text = chip.querySelector(".skill-filter-text");
        if (text) text.textContent = loc`Showing ${shown} of ${rows.length} skills`;
      }
      // The filters put aside by All skills come back with one press, until they are restored or the tab is left.
      if (restore) restore.hidden = !skillFilterActive(state._skillFilterRestore);
    };
    // The count speaks only when the user narrows the list, not on every redraw of the sheet.
    const speak = () => {
      (chip ?? count)?.setAttribute("aria-live", "polite");
      count?.setAttribute("aria-live", "polite");
      filter();
    };
    const setFilters = ({ search: text = "", trainedOnly = false } = {}) => {
      search.value = text;
      trained.checked = trainedOnly;
      speak();
    };
    search.addEventListener("input", speak);
    trained.addEventListener("change", speak);
    chip?.querySelector(".skill-clear")?.addEventListener("click", () => {
      setFilters();
      search.focus();
    });
    restore?.addEventListener("click", () => {
      const saved = state._skillFilterRestore;
      state._skillFilterRestore = null;
      setFilters(saved ?? {});
      search.focus();
    });
    filter();
  }
}

/** Whether a Skills filter narrows the list: a search with text in it, or Trained skills only. */
export const skillFilterActive = filters => !!(String(filters?.search ?? "").trim() || filters?.trainedOnly === true);

/**
 * All skills from the Play tab (docs/design/player-experience.md §6.1): the Skills list is shown whole, with the
 * filters in force put aside in `state._skillFilterRestore` so one press brings them back. Nothing is put aside
 * when no filter was narrowing the list. Returns the search field, which takes the keyboard.
 */
export function showAllSkills(element, state = {}) {
  const before = { search: state._skillSearch ?? "", trainedOnly: state._trainedOnly === true };
  if (skillFilterActive(before)) state._skillFilterRestore = before;
  state._skillSearch = "";
  state._trainedOnly = false;
  const search = element?.querySelector?.(".skill-search"),
    trained = element?.querySelector?.(".trained-filter");
  if (search) search.value = "";
  if (trained) trained.checked = false;
  search?.dispatchEvent?.(new Event("input", { bubbles: true }));
  return search ?? null;
}

/** Leaving Skills drops the filters All skills put aside: they belonged to that visit. */
export function forgetSkillFilterRestore(element, state = {}) {
  state._skillFilterRestore = null;
  const restore = element?.querySelector?.(".skill-restore");
  if (restore) restore.hidden = true;
}

/** Narrow the combat toolbox to the tools whose text matches the search, opening the groups that hold them. */
export function filterCombatTools(element, state = {}) {
  const box = element.querySelector(".combat-toolbox");
  const search = box?.querySelector(".combat-tool-search");
  // Rendering only another part keeps this element, and its listener, in place.
  if (!search || search.dataset.sc2Filter) return;
  search.dataset.sc2Filter = "true";
  search.value = state._toolSearch ?? "";
  const allDetails = [...box.querySelectorAll(".combat-tool-groups details")];
  // Open states from before a search began, restored when the search is cleared.
  let remembered = null;
  const apply = () => {
    state._toolSearch = search.value;
    const query = search.value.trim().toLocaleLowerCase();
    if (query && !remembered) remembered = new Map(allDetails.map(details => [details, details.open]));
    const entries = box.querySelectorAll(".tool-actions > *, .combat-tool-group p:not(.tool-hint, .hint)");
    // The same rule as every other tool search: each word typed appears, in any order.
    for (const entry of entries) entry.hidden = !!query && !searchMatches(entry.textContent.toLocaleLowerCase(), query);
    let matches = 0;
    for (const details of allDetails) {
      const visible = [...details.querySelectorAll(".tool-actions > *, p:not(.tool-hint, .hint)")].some(
        entry => !entry.hidden
      );
      if (details.classList.contains("combat-tool-group") && visible) matches++;
      details.hidden = !!query && !visible;
      if (query) details.open = visible;
      else if (remembered) details.open = remembered.get(details);
    }
    if (!query) remembered = null;
    box.querySelector(".combat-tool-empty").hidden = !query || matches > 0;
  };
  search.addEventListener("input", apply);
  if (search.value) apply();
}

/** Mark each combat tool with its time where the rules give one, and copy pinned tools to the top of Play. */
export function pinCombatTools(element, context = {}, state = {}) {
  const box = element.querySelector(".combat-toolbox");
  const costs = context.actionCosts ?? {};
  for (const control of element.querySelectorAll("button[data-action]")) {
    const cost = costs[control.dataset.action];
    if (cost) control.dataset.sc2Cost = cost;
  }
  const slot = element.querySelector(".pinned-tools");
  if (!box || !slot) return;
  const pinned = new Set(context.pinnedTools ?? []);
  const shown = new Set();
  slot.replaceChildren();
  for (const control of box.querySelectorAll("button[data-action]:not(.gc-review, .pin-mode)")) {
    const tool = [control.dataset.action, control.dataset.condition, control.dataset.resource]
      .filter(Boolean)
      .join(":");
    control.dataset.tool = tool;
    control.classList.toggle("pinned", pinned.has(tool));
    control.setAttribute("aria-pressed", pinned.has(tool) && context.pinMode ? "true" : "false");
    if (!context.pinMode) control.removeAttribute("aria-pressed");
    if (!pinned.has(tool) || shown.has(tool)) continue;
    shown.add(tool);
    slot.append(control.cloneNode(true));
  }
  slot.hidden = !shown.size;
  box.classList.toggle("pinning", !!context.pinMode);
  if (box.dataset.sc2Pinning) return;
  box.dataset.sc2Pinning = "true";
  // In pin mode a tool is chosen for pinning, so the choice must not also run it.
  box.addEventListener(
    "click",
    event => {
      if (!box.classList.contains("pinning")) return;
      const control = event.target.closest?.("button[data-tool]");
      if (!control) return;
      event.preventDefault();
      event.stopPropagation();
      state.togglePin?.(control.dataset.tool);
    },
    true
  );
}

/**
 * Bring a field to the middle of the pane that scrolls around it, and move nothing else: scrollIntoView would also
 * scroll the window's own content, hiding the sheet's header and step tiles.
 */
export function scrollWithin(field) {
  const view = field?.ownerDocument?.defaultView;
  let centred = false;
  for (let node = field?.parentElement; node && node !== field.ownerDocument.body; node = node.parentElement) {
    const overflow = view?.getComputedStyle?.(node)?.overflowY ?? "";
    if (!/(auto|scroll)/.test(overflow) || node.scrollHeight <= node.clientHeight) continue;
    const box = field.getBoundingClientRect(),
      outer = node.getBoundingClientRect();
    if (!centred) {
      node.scrollTop += box.top - outer.top - (outer.height - box.height) / 2;
      centred = true;
      continue;
    }
    // A pane further out (the whole sheet, when it is narrow and stacked) moves only as far as it must for the
    // field to show: its header and step tiles stay where they can.
    if (box.bottom > outer.bottom) node.scrollTop += box.bottom - outer.bottom + 8;
    else if (box.top < outer.top) node.scrollTop -= outer.top - box.top + 8;
  }
}

/**
 * A step waiting on the Play tab (a Defense check, a check the GC asked for) marks that tab's label while another
 * tab is open (docs/design/player-experience.md §6.3). The mark is drawn by the stylesheet on the label itself, so
 * the rail and the tab row keep their height.
 */
export function markPlayTabWaiting(element, count = 0) {
  const tab = element?.querySelector?.('.sheet-tabs [data-tab="play"]');
  if (!tab) return false;
  const waiting = Number(count) > 0;
  tab.classList.toggle("sc2-tab-waiting", waiting);
  if (waiting) {
    tab.dataset.sc2Waiting = String(count);
    tab.setAttribute(
      "aria-description",
      count === 1 ? loc`1 step is waiting on this tab.` : loc`${count} steps are waiting on this tab.`
    );
  } else {
    delete tab.dataset.sc2Waiting;
    tab.removeAttribute("aria-description");
  }
  return waiting;
}
