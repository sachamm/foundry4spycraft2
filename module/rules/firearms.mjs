import { campaignRules } from "./campaign-rules.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { improvedVisionRangePlan } from "./senses.mjs";
import { sniperWeapon, eagleEyeState } from "./sniper.mjs";
import { loc } from "../i18n.mjs";
import { ruleName } from "./rule-name.mjs";
import { campaignCQBRange } from "./campaign-combat.mjs";
import { Refusal } from "../error-notices.mjs";
/** Weapon Basics Table 4.77, p.299; recoil table key, p.225. */
export const FIRE_MODES = { single: "Single-Shot", burst: "Burst", auto: "Full Auto" };
export const FIREARM_CATEGORIES = {
  backupPistol: {
    get label() {
      return loc`Backup pistol`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  holdoutPistol: {
    get label() {
      return loc`Holdout pistol`;
    },
    modes: ["single"],
    maxIncrements: 5
  },
  servicePistol: {
    get label() {
      return loc`Service pistol`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  backupRevolver: {
    get label() {
      return loc`Backup revolver`;
    },
    modes: ["single"],
    maxIncrements: 5
  },
  huntingRevolver: {
    get label() {
      return loc`Hunting revolver`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  serviceRevolver: {
    get label() {
      return loc`Service revolver`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  assaultRifle: {
    get label() {
      return loc`Assault rifle`;
    },
    modes: ["single", "burst", "auto"],
    maxIncrements: 10
  },
  boltActionRifle: {
    get label() {
      return loc`Bolt-action rifle`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  semiAutomaticRifle: {
    get label() {
      return loc`Semi-automatic rifle`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  breakActionShotgun: {
    get label() {
      return loc`Break-action shotgun`;
    },
    modes: ["single"],
    maxIncrements: 5
  },
  pumpActionShotgun: {
    get label() {
      return loc`Pump-action shotgun`;
    },
    modes: ["single"],
    maxIncrements: 5
  },
  semiAutomaticShotgun: {
    get label() {
      return loc`Semi-automatic shotgun`;
    },
    modes: ["single"],
    maxIncrements: 5
  },
  lightSMG: {
    get label() {
      return loc`Light submachine gun`;
    },
    modes: ["single", "burst", "auto"],
    maxIncrements: 10
  },
  heavySMG: {
    get label() {
      return loc`Heavy submachine gun`;
    },
    modes: ["single", "burst", "auto"],
    maxIncrements: 10
  },
  saw: {
    get label() {
      return loc`Squad automatic weapon`;
    },
    modes: ["burst", "auto"],
    maxIncrements: 10
  },
  gpmg: {
    get label() {
      return loc`General purpose machine gun`;
    },
    modes: ["burst", "auto"],
    maxIncrements: 10
  },
  hmg: {
    get label() {
      return loc`Heavy machine gun`;
    },
    modes: ["burst", "auto"],
    maxIncrements: 10
  },
  flamethrower: {
    get label() {
      return loc`Flamethrower`;
    },
    modes: ["single", "burst", "auto"],
    maxIncrements: 5
  },
  grenadeLauncher: {
    get label() {
      return loc`Grenade launcher`;
    },
    modes: ["single"],
    maxIncrements: 10
  },
  missileLauncher: {
    get label() {
      return loc`Missile launcher`;
    },
    modes: ["single"],
    maxIncrements: 10,
    locked: true
  },
  mortar: {
    get label() {
      return loc`Mortar`;
    },
    modes: ["single"],
    maxIncrements: 10,
    locked: true
  },
  rocketLauncher: {
    get label() {
      return loc`Rocket launcher`;
    },
    modes: ["single"],
    maxIncrements: 10,
    locked: true
  }
};
const nfm = qualities =>
  String(qualities ?? "")
    .match(/\bNFM\s*\(([SBF/]+)\)/)?.[1]
    ?.split("/")
    .map(code => ({ S: "single", B: "burst", F: "auto" })[code]);
export function firearmDefaults(sourceTable = "", qualities = "") {
  const text = sourceTable.toLowerCase();
  const labels = [
    ["mortar", "mortar"],
    ["grenade launcher", "grenadeLauncher"],
    ["missile launcher", "missileLauncher"],
    ["rocket launcher", "rocketLauncher"],
    ["squad automatic weapon", "saw"],
    ["general purpose machine gun", "gpmg"],
    ["heavy machine gun", "hmg"],
    ["flamethrower", "flamethrower"],
    ["backup pistol", "backupPistol"],
    ["holdout pistol", "holdoutPistol"],
    ["service pistol", "servicePistol"],
    ["backup revolver", "backupRevolver"],
    ["hunting revolver", "huntingRevolver"],
    ["service revolver", "serviceRevolver"],
    ["assault rifle", "assaultRifle"],
    ["bolt-action rifle", "boltActionRifle"],
    ["semi-automatic rifle", "semiAutomaticRifle"],
    ["break-action shotgun", "breakActionShotgun"],
    ["pump-action shotgun", "pumpActionShotgun"],
    ["semi-automatic shotgun", "semiAutomaticShotgun"],
    ["light submachine gun", "lightSMG"],
    ["heavy submachine gun", "heavySMG"]
  ];
  const category = labels.find(([label]) => text.includes(label))?.[1] ?? "other",
    base = FIREARM_CATEGORIES[category];
  return { weaponCategory: category, fireModes: base ? (nfm(qualities) ?? [...base.modes]) : [] };
}
export function weaponFireModes(weapon, system = {}) {
  const base = FIREARM_CATEGORIES[weapon.weaponCategory];
  if (base?.locked) return ["single"];
  let modes = weapon.fireModes?.length
    ? [...weapon.fireModes]
    : (nfm(weapon.qualities) ??
      (base
        ? [...base.modes]
        : !weapon.weaponCategory &&
            ["handgun", "rifle", "shotgun", "submachineGun", "tactical", "guided", "indirectFire"].includes(
              weapon.proficiency
            )
          ? ["single"]
          : []));
  if (base && /Revolver$/.test(weapon.weaponCategory) && system.activeFeatNames?.includes("Revolver Basics"))
    modes.push("burst");
  return [...new Set(modes)];
}
export function firearmContext(system, weapon, { fireMode = weapon.fireMode, recoilStrengthIncrease = 0 } = {}) {
  const modes = weaponFireModes(weapon, system);
  if (!modes.length) return { firearm: false, recoilPenalty: 0, blocked: false, modes: [] };
  const mode = fireMode || modes[0],
    strength =
      Number(system.abilities?.str?.value ?? 10 + 2 * (system.abilities?.str?.mod ?? 0)) + recoilStrengthIncrease,
    recoil = Math.max(
      0,
      (Number(weapon.recoil) || 0) - (/\bCLS\b/.test(weapon.qualities ?? "") && weapon.stockExtended ? 2 : 0)
    ),
    gap = Math.max(0, recoil - strength);
  const blocked = !modes.includes(mode) || modes.some(m => !Object.hasOwn(FIRE_MODES, m));
  return {
    firearm: true,
    modes,
    fireMode: mode,
    fireModeLabel: FIRE_MODES[mode] ?? mode,
    recoil,
    recoilStrength: strength,
    recoilPenalty: gap ? (mode === "single" ? -1 : -gap) : 0,
    blocked,
    reason: blocked ? loc`Choose one of this weapon’s currently available fire modes.` : "",
    legacyModeReview: !weapon.weaponCategory
  };
}

/** Exact distance penalties, pp.225,347. No distance means an unmeasured quick roll. */
export function rangedAttackContext(
  system,
  weapon,
  { distanceFeet = null, rangeIncrement = weapon.range, ...sensoryOptions } = {}
) {
  const category = FIREARM_CATEGORIES[weapon.weaponCategory],
    rangePenaltyPerIncrement = ["mortar", "rocketLauncher"].includes(weapon.weaponCategory) ? 3 : 2,
    increment = Number(rangeIncrement),
    base = Number(weapon.maxRangeIncrements) || category?.maxIncrements,
    hurled = ["hurled", "exoticHurled"].includes(weapon.proficiency),
    maximum = base ? (hurled ? Math.min(10, base + Math.max(0, system?.abilities?.str?.mod ?? 0)) : base) : 0;
  if (distanceFeet === null || distanceFeet === undefined || distanceFeet === "")
    return {
      rangeKnown: false,
      rangePenalty: 0,
      rangePenaltyPerIncrement,
      rangeBlocked: false,
      ...(Number.isFinite(increment) && increment > 0 ? { rangeIncrement: increment } : {}),
      ...(Number.isFinite(increment) && increment > 0 && maximum
        ? { maxIncrements: maximum, maximumRange: increment * maximum }
        : {})
    };
  const distance = Number(distanceFeet);
  if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(increment) || increment <= 0)
    return {
      rangeKnown: true,
      rangePenalty: 0,
      rangeBlocked: true,
      rangeReason: loc`Enter a nonnegative distance for a weapon with a positive range increment.`
    };
  if (!base)
    return {
      rangeKnown: true,
      rangePenalty: 0,
      rangeBlocked: true,
      rangeReason: loc`Set this weapon’s source category or base maximum range increments before measuring its attack.`
    };
  const used = Math.max(1, Math.ceil(distance / increment)),
    blocked = distance > increment * maximum;
  return {
    rangeKnown: true,
    rangePenaltyPerIncrement,
    distanceFeet: distance,
    rangeIncrement: increment,
    incrementsUsed: used,
    maxIncrements: maximum,
    maximumRange: increment * maximum,
    ...improvedVisionRangePlan(system, used > 1 ? -rangePenaltyPerIncrement * (used - 1) : 0, {
      ...sensoryOptions,
      distanceFeet
    }),
    rangeBlocked: blocked,
    rangeReason: blocked ? loc`The target is beyond this weapon’s maximum range.` : ""
  };
}

/** Character range benefits, pp.180–182. Positive multipliers combine by p.329. */
export function weaponRangeEffects(system, weapon, { firearm = false, loadPenalty = 0 } = {}) {
  const feats = new Set(system.activeFeatNames ?? []),
    hurled = ["hurled", "exoticHurled"].includes(weapon.proficiency),
    factors = [],
    notes = [];
  const grenade = hurled && /grenade/i.test(ruleName(weapon)),
    grenadeBonus = grenade && feats.has("Grenade Basics") ? 5 : 0,
    eagle = eagleEyeState(system);
  const eagleBonus = eagle.active && sniperWeapon(weapon) && Number(weapon.range) > 0 ? eagle.rangeIncrease : 0,
    flat = grenadeBonus + eagleBonus;
  let errorReduction = grenadeBonus ? 2 : 0,
    roundToFive = false;
  if (grenadeBonus) notes.push(loc`Grenade Basics: range increment +5 ft.; error –2, minimum 1.`);
  if (eagleBonus)
    notes.push(
      loc`Eagle Eye: range increment ${eagleBonus >= 0 ? "+" : ""}${eagleBonus} ft. for this scene, before range multipliers (p.80).`
    );
  if (feats.has("Marksmanship Supremacy")) {
    if (firearm) factors.push(2);
    else if (hurled) factors.push(3);
    if (firearm || hurled) notes.push(loc`Marksmanship Supremacy replaces Mastery’s range benefit.`);
  } else if (feats.has("Marksmanship Mastery")) {
    if (firearm) {
      factors.push(1.5);
      roundToFive = true;
    } else if (hurled) factors.push(2);
    if (firearm || hurled) notes.push(loc`Marksmanship Mastery range benefit.`);
  }
  if (weapon.proficiency === "indirectFire" && feats.has("Bombard")) {
    factors.push(2);
    errorReduction++;
    notes.push(
      loc`Bombard: range increment doubled; error –1 (min 1). The DC to reduce this attack's damage is 2 higher; on a miss, roll deviation twice, keep the better (p.180).`
    );
  }
  if (weapon.proficiency === "guided" && feats.has("Guided Weapon Basics")) {
    factors.push(2);
    errorReduction++;
    notes.push(
      loc`Guided Weapon Basics: range increment doubled; error –1, minimum 1. On a miss roll deviation twice and keep the better (p.181).`
    );
  }
  const multiplier = factors.length ? 1 + factors.reduce((n, f) => n + f - 1, 0) : 1;
  const campaign = (system.campaignEffects ?? campaignRules()).rangeIncrementMultiplier ?? 1;
  if (!Number.isFinite(campaign) || campaign < 1)
    throw new Refusal(loc`Review the campaign's range-increment multiplier.`);
  const combinedMultiplier = multiplier + campaign - 1;
  let increment = ((Number(weapon.range) || 0) + flat) * combinedMultiplier;
  if (campaign !== 1)
    notes.push(loc`Campaign range multiplier ×${campaign}; combined multiplier ×${combinedMultiplier}.`);
  if (roundToFive) increment = 5 * Math.ceil(increment / 5);
  // Fixed range benefits precede multipliers; carrying penalties reduce the resulting increment.
  increment = Math.max(0, increment + (hurled ? loadPenalty : 0));
  return {
    increment,
    multiplier: combinedMultiplier,
    flat,
    errorReduction,
    notes,
    cqbRange: campaignCQBRange([...feats], system.campaignEffects ?? campaignRules())
  };
}

/** Aim/Brace, p.354, and Marksmanship/Sharpshooter, p.182. Conditions are declared for this roll. */
export function aimBraceContext(
  system,
  weapon,
  {
    aimed = false,
    braced = false,
    stableSurface = false,
    attackAction = "other",
    trained = false,
    firearm = false,
    ranged = false
  } = {}
) {
  const feats = new Set(system.activeFeatNames ?? []),
    notes = [];
  const reject = reason => ({
    blocked: true,
    reason,
    aimBonus: 0,
    braceBonus: 0,
    recoilStrengthIncrease: 0,
    threatIncrease: 0,
    notes: []
  });
  if (!["standard", "autofire", "other"].includes(attackAction)) return reject(loc`Choose a supported attack action.`);
  if ((aimed || braced) && !ranged) return reject(loc`Aim and Brace here apply to ranged attacks.`);
  if (braced && !firearm)
    return reject(
      loc`This Brace workflow requires a firearm or heavy weapon; special hurled-weapon bracing remains for table resolution.`
    );
  if (braced && !stableSurface && !feats.has("Marksmanship Basics"))
    return reject(loc`Brace requires a stable surface or Marksmanship Basics.`);
  const aimBonus = aimed && attackAction === "standard" ? (feats.has("Marksmanship Mastery") ? 2 : 1) : 0;
  const braceBonus = braced && ["standard", "autofire"].includes(attackAction) ? 1 : 0;
  let threatIncrease = 0;
  if (braced && feats.has("Sharpshooter Mastery")) threatIncrease++;
  if (aimed && feats.has("Sharpshooter Supremacy")) threatIncrease += 2;
  if (aimed && !trained)
    notes.push(loc`Untrained Aim takes a full action (Proficiency tag, p.352); its time cannot be reduced.`);
  if (aimed)
    notes.push(
      loc`Aim remains valid for this target (no movement over 5 ft.): attack +${aimBonus}. The Aim card shows whether its Initiative Count +1 was added.`
    );
  if (braced)
    notes.push(
      loc`Brace holds: attacker hasn't moved and target is in the chosen 90° cone; recoil Strength +2; attack +${braceBonus}; Reflex ${bracedReflexPenalty(system)}; Initiative Count +1 when Brace was taken.`
    );
  if (braced && system.conditionContext?.prone === true)
    notes.push(loc`Prone: Brace may be taken as a free action (p.342).`);
  if (aimed && braced)
    notes.push(
      system.conditionContext?.prone === true
        ? loc`Prone permits free Brace; Aim uses its normal action.`
        : feats.has("Marksmanship Basics")
          ? loc`Marksmanship Basics permits free Brace with Aim.`
          : loc`Aim and Brace require separate actions.`
    );
  return {
    blocked: false,
    braceAction: braced
      ? system.conditionContext?.prone === true || (aimed && feats.has("Marksmanship Basics"))
        ? "free"
        : "half"
      : null,
    aimed: !!aimed,
    braced: !!braced,
    attackAction,
    aimBonus,
    braceBonus,
    aimAction: aimed ? (trained ? "half" : "full") : null,
    recoilStrengthIncrease: braced ? 2 : 0,
    threatIncrease,
    notes
  };
}
export function bracedReflexPenalty(system) {
  return system.activeFeatNames?.includes("Marksmanship Basics") ? -1 : -4;
}

/** Grenade-launcher direct/indirect use, Table 4.77 p.299, and Table 4.57 mount footnotes p.270. */
export function launcherOperationPlan(
  weapon,
  { indirectFire = false, underbarrelMountConfirmed = false, usingIntegralTripod = false, vehicleMounted = false } = {}
) {
  if (weapon.weaponCategory !== "grenadeLauncher") return { applicable: false, blocked: false, notes: [] };
  const requirement = weapon.mountRequirement ?? "",
    underbarrel = underbarrelMountConfirmed === true,
    tripod = usingIntegralTripod === true,
    vehicle = vehicleMounted === true,
    indirect = indirectFire === true;
  let reason = "";
  if (!["", "underbarrel", "optionalUnderbarrel", "tripodOrVehicle"].includes(requirement))
    reason = loc`Review this launcher’s firing-mount requirement.`;
  else if (underbarrel && !["underbarrel", "optionalUnderbarrel"].includes(requirement))
    reason = loc`This catalog entry does not provide an underbarrel version.`;
  else if (tripod && requirement !== "tripodOrVehicle")
    reason = loc`This launcher does not provide the automatic launcher’s integral tripod.`;
  else if (requirement === "underbarrel" && !underbarrel)
    reason = loc`This launcher may fire only while attached to a compatible rifle’s underbarrel upgrade location (p.270).`;
  else if (requirement === "tripodOrVehicle" && !tripod && !vehicle)
    reason = loc`This automatic grenade launcher requires its integral tripod or attachment to a vehicle (p.270).`;
  const proficiency = indirect ? "indirectFire" : "tactical",
    ability = indirect ? "int" : "dex",
    untrainedPenalty = indirect ? -10 : -6;
  return {
    applicable: true,
    blocked: !!reason,
    reason,
    mode: indirect ? "indirect" : "direct",
    proficiency,
    ability,
    untrainedPenalty,
    mountRequirement: requirement,
    underbarrelMountConfirmed: underbarrel,
    usingIntegralTripod: tripod,
    vehicleMounted: vehicle,
    notes: [
      loc`Grenade launcher: ${indirect ? loc`out-of-sight indirect fire, Indirect/INT, untrained −10` : loc`direct fire within line of sight, Tactical/DEX, untrained −6`} (p.299).`,
      ...(underbarrel
        ? [loc`Compatible rifle underbarrel attachment confirmed; apply the host rifle’s recoil reduction separately.`]
        : []),
      ...(tripod ? [loc`Integral tripod in use.`] : [])
    ]
  };
}

/** Mortar firing space and physical assembly, p.315; action completion is recorded at the table. */
export function mortarOperationPlan(weapon, { mortarSpaceConfirmed = false } = {}) {
  if (weapon.weaponCategory !== "mortar") return { applicable: false, blocked: false, notes: [] };
  const disassembled = weapon.disassembled === true,
    space = mortarSpaceConfirmed === true;
  const reason = disassembled
    ? loc`This mortar cannot fire while disassembled (p.315).`
    : !space
      ? loc`Confirm outdoor use or a very large indoor area suitable for the mortar’s high-arc trajectory (p.315).`
      : "";
  return {
    applicable: true,
    blocked: !!reason,
    reason,
    disassembled,
    mortarSpaceConfirmed: space,
    assemblyHalfActions: weapon.assemblyHalfActions ?? 0,
    notes: [loc`Mortar: indirect fire; outdoor or very large indoor firing space confirmed (p.315).`]
  };
}

// Bracing a weapon as part of a Reflex save plan.
rollPipeline.register({
  id: "braceSaveTerm",
  kinds: ["save"],
  order: 9430,
  terms({ system, saveKey, input }) {
    const penalty = saveKey === "ref" && input.braced ? bracedReflexPenalty(system) : 0;
    return {
      rowAt: 40,
      rows: [[loc`Brace`, penalty]],
      flavorAt: 110,
      flavor: penalty ? loc` — Brace ${penalty}` : ""
    };
  }
});

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "firearmsRecord", order: 9680, record: ["launcherOperation", "mortarOperation"] });
