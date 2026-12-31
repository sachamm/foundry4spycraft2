/**
 * The "rangedAttack" roll dialog. Its own fields are in templates/rolls/ranged-attack-options.hbs (#248); a rule adds
 * its own piece by registering a `dialog` contributor for "rangedAttack" with an `at` position, placed by the
 * template's sc2slot. The template's fields sit at 10-40 (targets, mounts, fog), 60 (light), 70 (senses), 80 (mortar),
 * 90 (grenade launcher), 100 (underbarrel), 110 (tripod), 140 (attack action and Aim), 150 (Brace), 170 (fire mode).
 */
import { trackedBrace } from "../tracked-brace.mjs";
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { FOG_SMOKE, AMBIENT_LIGHT } from "../../rules/senses.mjs";
import { FIRE_MODES } from "../../rules/firearms.mjs";
import { aimMarked, aimTargetOf } from "../../rules/combat-actions.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";
import { classFeatureLevels } from "../../rules/class-features.mjs";
import { sniperWeapon } from "../../rules/sniper.mjs";

export { aimTargetOf };
import { loc } from "../../i18n.mjs";

/** A once-per-period ability's box: disabled, with the reason, when it cannot be chosen now. Nothing if not owned. */
function limitedChoice(choices, id, label) {
  const status = choices.find(entry => entry.id === id);
  if (!status) return [];
  const reason = status.counterReview
    ? loc`Review this ability's use count before choosing it.`
    : !(status.remaining > 0)
      ? loc`No uses remain in the current period.`
      : "";
  return [{ id, label, reason }];
}
const hunter = actor =>
  actor?.system?.classOptionSelections?.some(s => s.classId === "scout" && s.name === "Game Hunter");
const cqbThreat = actor =>
  actor?.system?.activeFeatNames?.some(name => ["CQB Mastery", "CQB Supremacy"].includes(name));

/** What the template shows, from the acting character, the weapon, its preview and the roll options. */
export function rangedAttackDialogContext({ actor, item, options, preview = {} }) {
  const brace = trackedBrace(actor, item, aimTargetOf(options));
  const choices = actor?.limitedUseStatus ?? [],
    system = item?.system ?? {},
    sniper = sniperWeapon(system);
  return {
    range: preview.range,
    limited: [
      ...limitedChoice(choices, "oneInAMillion", loc`One in a Million (Soldier 14; once/session)`),
      ...(sniper
        ? limitedChoice(
            choices,
            "millionDollarSkill",
            loc`Million Dollar Skill: Sniper 10, roll twice and choose (once/round; eligible weapon)`
          )
        : [])
    ],
    cqbThreat: cqbThreat(actor) === true,
    gameHunter: hunter(actor) === true,
    surpriseShot: (classFeatureLevels(actor?.system)?.sniper ?? 0) >= 2 && sniper,
    cunningPlan: limitedChoice(
      choices,
      "cunningPlan",
      loc`Cunning Plan: Schemer 2, free action to reduce error range (shared scene uses)`
    ),
    fogSmoke: Object.entries(FOG_SMOKE).map(([id, row]) => ({ id, label: row.label })),
    ambientLight: Object.entries(AMBIENT_LIGHT).map(([id, row]) => ({ id, label: row.label })),
    nightTraining: actor?.system?.activeFeatNames?.includes("Night Training") === true,
    mortar: system.weaponCategory === "mortar",
    grenadeLauncher: system.weaponCategory === "grenadeLauncher",
    underbarrel: ["underbarrel", "optionalUnderbarrel"].includes(system.mountRequirement),
    underbarrelRequired: system.mountRequirement === "underbarrel",
    tripod: system.mountRequirement === "tripodOrVehicle",
    braced: options?.braced ?? !!brace,
    stableSurface: options?.stableSurface ?? brace?.surface,
    aimed: aimMarked(actor?.getFlag?.("spycraft2", "aim"), globalThis.game?.combat, aimTargetOf(options)),
    firearm: Boolean(preview.firearm),
    fireModes: (preview.modes ?? []).map(mode => ({
      id: mode,
      label: FIRE_MODES[mode] ?? mode,
      selected: mode === preview.fireMode
    }))
  };
}

rollPipeline.register({
  id: "rangedAttackDialog",
  dialogs: ["rangedAttack"],
  layout: (context, pieces) => renderRollDialog("rangedAttack", rangedAttackDialogContext(context), pieces)
});

// The measured distance as a number (null when none was entered) and the vehicle mount as a yes or no.
rollPipeline.register({
  id: "rangedAttackDialogInput",
  dialogs: ["rangedAttack"],
  read: (context, input) => ({
    vehicleMounted: !!input.vehicleMounted,
    distanceFeet: input.distanceFeet === "" || input.distanceFeet == null ? null : Number(input.distanceFeet)
  })
});
