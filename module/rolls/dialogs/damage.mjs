/**
 * The "damage" roll dialog. Its own fields are in templates/rolls/damage-options.hbs (#248); a rule adds its own piece
 * by registering a `dialog` contributor for "damage" with an `at` position, placed by the template's sc2slot: 40 to 50
 * after the logged attack bonus (where the attack-benefit, Style Over Caliber, Boxing, team feat and Snake Strike
 * pieces go), 50 to 80 after sneak attack, 80 to 90 after Side Stance, 90 to 120 after the Standard Attack box,
 * 120 to 130 at the end of the form, 130 and up after it.
 */
import { conversionChoice, normalDamageType } from "../../rules/damage-conversion.mjs";
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";
import { loc } from "../../i18n.mjs";

const DAMAGE_MODES = Object.freeze({
  lethal: { damageType: "lethal", damageConversion: "none" },
  subdual: { damageType: "subdual", damageConversion: "none" },
  lethalToSubdual: { damageType: "subdual", damageConversion: "lethalToSubdual" },
  subdualToLethal: { damageType: "lethal", damageConversion: "subdualToLethal" }
});

/** What the template shows, from the hits and target choices the roll has worked out so far. */
export function damageDialogContext({
  item = null,
  attackBonusHits = [],
  automaticAttackBonus,
  sideHits = [],
  targetChoices,
  trickSneakHit,
  attackFacts
}) {
  const actors = targetChoices?.actors ?? [],
    nameOf = uuid => actors.find(a => a.uuid === uuid)?.name,
    selectedTarget =
      sideHits.length === 1
        ? sideHits[0].proof.targetUuid
        : (automaticAttackBonus?.proof.targetUuid ?? targetChoices?.selected),
    // The conversion the attack declared (p.345): the dialog starts from it rather than from "None".
    conversion = conversionChoice(attackFacts?.damageConversion),
    defaultKind = item?.system ? normalDamageType(item.system) : "lethal",
    damageMode =
      conversion === "lethalToSubdual"
        ? "lethalToSubdual"
        : conversion === "subdualToLethal"
          ? "subdualToLethal"
          : defaultKind === "subdual"
            ? "subdual"
            : "lethal";
  return {
    targets: actors.map(a => ({ uuid: a.uuid, name: a.name ?? "Character", selected: a.uuid === selectedTarget })),
    attackBonuses: attackBonusHits.map(h => ({
      uuid: h.message.uuid,
      selected: h.message.uuid === automaticAttackBonus?.message.uuid,
      label: `${h.proof.source} ${h.proof.sneakDice ? `+${h.proof.sneakDice}d6 sneak` : `+${h.proof.bonus}`} — ${nameOf(h.proof.targetUuid) ?? h.proof.manualTargetName ?? "Recorded target"}`
    })),
    sneakChecked: sideHits.length === 1 || Boolean(trickSneakHit),
    sideStance: sideHits.map(h => ({
      uuid: h.message.uuid,
      selected: sideHits.length === 1,
      label: loc`Round ${h.message.flags.spycraft2.rollCombat?.round ?? "?"} — ${nameOf(h.proof.targetUuid) ?? "Recorded opponent"}`
    })),
    standardChecked: sideHits.length === 1 || attackFacts?.attackAction === "standard",
    characterChecked: sideHits.length === 1 || Boolean(attackFacts?.targetActorUuid),
    flanked: Boolean(attackFacts?.targetFlanked),
    damageMode,
    convertedToSubdual: conversion === "lethalToSubdual",
    convertedToLethal: conversion === "subdualToLethal",
    hasDistance: Number.isFinite(attackFacts?.distanceFeet),
    distanceFeet: attackFacts?.distanceFeet,
    braced: Boolean(attackFacts?.braced)
  };
}

rollPipeline.register({
  id: "damageDialog",
  dialogs: ["damage"],
  layout: (context, pieces) => renderRollDialog("damage", damageDialogContext(context), pieces),
  read: (_context, input) => {
    const mode = input?.damageMode;
    if (typeof mode === "string" && Object.hasOwn(DAMAGE_MODES, mode)) return DAMAGE_MODES[mode];
    return null;
  }
});
