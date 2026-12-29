import { resolveStrafe } from "./fire-squares.mjs";
import { fieldsMarkup, optionsMarkup, raw } from "./dialog-kit.mjs";
import { characterName } from "../rules/token-numbers.mjs";
/** Baseline combat actions in play: the dialog sections that declare them and the buttons that settle them. */
import { esc } from "../html.mjs";
import { grappleBenefitDamageContributor } from "./grapple-damage.mjs";
import { grappleMovementContributor } from "./grapple-movement.mjs";
import { refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import { animalGrappleBenefitAllowed, validateAnimalGrapple } from "../rules/animal-grapple.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import {
  COVER_FIRE,
  FIRE_ACTIONS,
  GRAPPLE_BENEFITS,
  steelRainWeapon,
  autofireHits,
  blastIncrementFeet,
  blastProfile,
  burstHits,
  coverFireDC,
  coverFireOutcome,
  fireActionPlan,
  grappleBenefitChanges,
  grappleBenefitEligibility,
  grappleBenefitText,
  grappleOutcome,
  grappleOpeningContext,
  grappleSizeBonus,
  strafeHits
} from "../rules/combat-actions.mjs";
export {
  burstAutofireBatchPlan,
  makeBurstAutofireBatchIds,
  perHitBatchEvaluation
} from "../rules/burst-autofire-batch.mjs";
export { fireActionPlan, autofireHits, burstHits };
import { parseAmmunitionCode } from "../rules/ammunition.mjs";
import { markActionSpent } from "./gc/combat.mjs";
import { standUpPlan } from "../rules/combat-movement.mjs";
import { grappleTrickLines } from "../rules/grapple-tricks.mjs";
import { attackCharacterTargetChoices, observedAttackTargetChoices } from "./character-target.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import {
  spendWeaponShots,
  weaponAmmunition,
  weaponHasUnlimitedAmmunition,
  weaponShotsLeft
} from "./ammunition-use.mjs";
import { recentResults, recentResultsHint } from "./opposed-checks.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { grappleCardFacts } from "../rules/grapple-check.mjs";
import { withUndo } from "./undo.mjs";
import { actorToken, measureAttack, measureInto, targetedToken } from "./map.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { resolveHazardSave } from "./hazards.mjs";
import { byUserId, isLeadGM } from "../writers.mjs";
import { finalAttackOptions, finalWeaponReady, limitedFinalAttack } from "./final-attack.mjs";
import { triggerClaimUsed } from "../rules/triggered-attacks.mjs";
import { spendGCDice } from "../services/gc-dice.mjs";

const post = (actor, lines, flags = null) =>
  ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    ...(flags ? { flags: { spycraft2: flags } } : {}),
    content: lines
      .filter(Boolean)
      .map(line => `<p>${line}</p>`)
      .join("")
  });
const whole = value => (value === "" || value === null || value === undefined ? null : Math.trunc(Number(value)));
rollPipeline.register(grappleBenefitDamageContributor);
rollPipeline.register(grappleMovementContributor);

/* -------------------------------------------- */
/*  Declaring a fire action                      */
/* -------------------------------------------- */

/** The ranged attack dialog's fire action section, for firearms that can fire more than one shot. */
export function fireActionContent(preview, item, actor = null) {
  if (!preview?.firearm && steelRainWeapon(actor?.system, item?.system)) return steelRainContent();
  if (!preview?.firearm) return "";
  const modes = preview.modes ?? [],
    counted = weaponAmmunition(item),
    known = weaponShotsLeft(item),
    bottomless = !counted && known !== null,
    capacity = weaponHasUnlimitedAmmunition(item)
      ? (weaponShotsLeft(item) ?? parseAmmunitionCode(item.system.ammo)?.capacity ?? "")
      : counted
        ? counted.loaded
        : (known ?? parseAmmunitionCode(item?.system?.ammo)?.capacity ?? "");
  return fieldsMarkup([
    raw(`<fieldset class="spycraft2-fire-action"><legend>`),
    raw(loc`Fire action`),
    raw(`</legend>`),
    {
      select: "fireAction",
      label: loc`Action`,
      options: [
        ["", loc`One attack, as declared above`],
        ...(modes.includes("burst") ? [["burst", loc`Burst — Burst mode, 3 shots, error +1 (a Standard Attack)`]] : []),
        ...((modes.includes("single") || modes.includes("burst")) &&
        actor?.system?.activeFeatNames?.includes("Autofire Basics") === true
          ? [
              [
                "twoShotBurst",
                loc`Two-Shot Burst — Single-Shot or Burst mode, 2 shots, at most 2 hits (Autofire Basics)`
              ]
            ]
          : []),
        ...(modes.includes("auto")
          ? [
              ["autofire", loc`Autofire — Full Auto, 3 shots a volley, –1 a volley, error +2`],
              ["strafe", loc`Strafe — Full Auto, 3 shots a square, recoil doubled, error +2`]
            ]
          : []),
        ["coverFire", loc`Cover Fire — 5 shots, the target saves (no attack check)`],
        ["suppressiveFire", loc`Suppressive Fire — 5 shots at an empty square (no attack check)`]
      ]
    },
    // Only a Full Auto weapon can fire volleys or strafe: a single-shot weapon is never asked for a count.
    ...(modes.includes("auto")
      ? [
          {
            number: "fireCount",
            label: loc`Volleys (Autofire) or squares (Strafe)`,
            min: 1,
            max: 100,
            step: 1,
            value: 1
          }
        ]
      : []),
    raw(
      `<label>${loc`Shots left in the weapon`} <input type="number" name="shotsRemaining" min="0" step="1" value="${capacity}"${known !== null || counted || weaponHasUnlimitedAmmunition(item) ? " readonly" : ""} /></label>`
    ),
    raw(`<p class="hint">`),
    raw(
      counted
        ? loc`Burst, Autofire and Strafe set the fire mode they need. The shots fired are taken from the weapon.`
        : bottomless
          ? loc`Bottomless Clip: this weapon retains its ammunition.`
          : loc`Burst, Autofire and Strafe set the fire mode they need. Shots are not deducted for you.`
    ),
    raw(`</p></fieldset>`)
  ]);
}

/** Steel Rain's hurled-weapon fire actions: the Burst trick, Cover Fire and Suppressive Fire. */
function steelRainContent() {
  return fieldsMarkup([
    raw(`<fieldset class="spycraft2-fire-action"><legend>`),
    raw(loc`Fire action (Steel Rain)`),
    raw(`</legend>`),
    {
      select: "fireAction",
      label: loc`Action`,
      options: [
        ["", loc`One attack, as declared above`],
        ["burst", loc`Burst — 3 hurled weapons, error +1 (a Standard Attack)`],
        ["coverFire", loc`Cover Fire — 5 hurled weapons, the target saves (no attack check)`],
        ["suppressiveFire", loc`Suppressive Fire — 5 hurled weapons at an empty square (no attack check)`]
      ]
    },
    { number: "shotsRemaining", label: loc`Hurled weapons of this kind on you`, min: 0, step: 1 },
    raw(`<p class="hint">`),
    raw(loc`Each “shot” is one hurled weapon thrown. They are not deducted for you (p.182).`),
    raw(`</p></fieldset>`)
  ]);
}

/** What the section's fields mean for the roll. */
export function fireActionInput(input = {}) {
  // Burst chosen in the Fire mode select alone means the Burst action: the two are one choice (p.355).
  const action = input.fireAction || (input.fireMode === "burst" ? "burst" : "");
  if (!action) return null;
  const countEntered = whole(input.fireCount);
  // Burst needs Burst mode and Autofire or Strafe Full Auto, so the action sets the mode.
  const mode = FIRE_ACTIONS[action]?.mode;
  return {
    fireAction: action,
    ...(mode ? { fireMode: mode } : {}),
    fireVolleys: action === "autofire" ? countEntered : null,
    fireSquares: action === "strafe" ? countEntered : null,
    shotsRemaining: whole(input.shotsRemaining),
    // Each fire action is its own kind of attack action for Aim and Brace.
    ...(["burst", "twoShotBurst"].includes(action) ? { attackAction: "standard" } : {}),
    ...(action === "autofire" ? { attackAction: "autofire" } : {}),
    ...(["strafe", "suppressiveFinal"].includes(action) ? { attackAction: "other", aimed: false } : {})
  };
}

rollPipeline.register({
  id: "fireActionContent:rangedAttack",
  dialogs: ["rangedAttack"],
  order: 9740,
  dialog: ({ preview, item, actor }) => [{ at: 175, html: fireActionContent(preview, item, actor) }],
  read: (context, input) => fireActionInput(input)
});

// The same section on the ordinary attack dialog, so an NPC's or a Play-tab attack reaches Burst, Autofire, Strafe,
// Cover Fire and Suppressive Fire from its one attack button.
rollPipeline.register({
  id: "fireActionContent:attack",
  dialogs: ["attack"],
  order: 9740,
  dialog: ({ actor, item }) => {
    let preview;
    try {
      preview = actor?.weaponAttack?.(item) ?? null;
    } catch {
      return null;
    }
    const html = fireActionContent(preview, item, actor);
    return html ? [{ at: 65, html }] : null;
  },
  read: ({ entered }) => fireActionInput(entered ?? {})
});

/** Pummel on the quick attack dialog, for unarmed attacks. */
export function pummelContent(item) {
  const unarmed = item?.system?.proficiency === "unarmed" || /\bNKL\b/.test(item?.system?.qualities ?? "");
  return unarmed
    ? `<label><input type="checkbox" name="pummel" /> ${loc`Pummel: an unarmed Standard Attack taking a full action, for double subdual damage (p.358)`}</label>`
    : "";
}

rollPipeline.register({
  id: "pummelContent:attack",
  dialogs: ["attack"],
  order: 65,
  dialog: ({ item }) => [{ at: 55, html: pummelContent(item) }],
  read: ({ entered }) => (entered?.pummel === true ? { pummel: true, attackAction: "standard" } : null)
});

/* -------------------------------------------- */
/*  Cover Fire and Suppressive Fire              */
/* -------------------------------------------- */

/** An opponent's name in the Cover Fire list; an unlinked token is marked so it is not confused with its sheet. */
export function coverFireTargetLabel(target) {
  if (!target?.isToken) return target?.name ?? "";
  const scene = target.token?.parent?.name;
  return scene ? loc`${target.name} (token on ${scene})` : loc`${target.name} (token)`;
}

/** Use the chosen opponent's token, rather than the first target in the attack dialog. */
export function coverFireTargetIssue(actor, item, target, input = {}, { requireFacts = false } = {}) {
  const turns = game.combat?.turns ?? [];
  const own = turns.find(row => row.actor?.uuid === actor.uuid),
    other = turns.find(row => row.actor?.uuid === target?.uuid);
  if (target && (actorOutOfFight(target) || other?.isDefeated))
    return loc`Choose an opponent who is still able to act.`;
  const ownToken = own?.token ?? actor.token ?? actor.getActiveTokens?.()?.[0]?.document;
  const targetToken = other?.token ?? target?.token ?? target?.getActiveTokens?.()?.[0]?.document;
  if (target?.uuid === actor.uuid || ownToken?.disposition * targetToken?.disposition >= 0)
    return loc`Cover Fire targets an opponent. Choose someone on the other side.`;
  let measured = null;
  try {
    const token = other?.token?.object ?? target?.getActiveTokens?.()?.[0] ?? target?.token?.object;
    if (token) measured = measureAttack(actor, {}, token);
  } catch {
    /* Without a map the dialog asks for the missing facts. */
  }
  if (measured?.targetEngaged)
    return loc`Cover Fire cannot target an opponent in melee (p.356). Choose another opponent.`;
  const distance =
      measured?.distanceFeet ??
      (input.distanceFeet === "" || input.distanceFeet == null ? null : Number(input.distanceFeet)),
    maximum = actor.weaponAttack(item, { ...input, distanceFeet: null }).maximumRange;
  if (!Number.isFinite(maximum) || maximum <= 0)
    return loc`Set this weapon’s range increment and category before laying Cover Fire.`;
  if (Number.isFinite(distance) && distance > Math.floor(maximum / 2))
    return loc`Cover Fire reaches half the weapon's maximum range: ${Math.floor(maximum / 2)} ft.`;
  if (requireFacts && !measured) {
    if (!Number.isFinite(distance) || distance < 0)
      return loc`Enter the distance to the chosen opponent; the map cannot measure it.`;
    if (input.targetNotInMelee !== true)
      return loc`Confirm that the chosen opponent is not in melee; the map cannot determine it.`;
  }
  return "";
}

/** Cover Fire: no attack check; the chosen opponent makes a Will save. */
export async function coverFire(actor, item, input = {}) {
  const dc = coverFireDC(actor.system.attack?.ranged ?? 0);
  const shots = weaponHasUnlimitedAmmunition(item) ? null : whole(input.shotsRemaining);
  if (shots !== null && shots < COVER_FIRE.shots) return refuse(loc`Cover Fire takes 5 shots.`);
  // In a fight the list holds the fight's characters and the map's targets, not every sheet in the world.
  const fighting = new Set(
    // A defeated combatant cannot be pinned down, so it is left off.
    (game.combat?.started ? (game.combat.turns ?? []) : [])
      .filter(t => !t.isDefeated)
      .map(t => t.actor?.uuid)
      .filter(Boolean)
  );
  for (const token of game.user?.targets ?? []) if (token.actor?.uuid) fighting.add(token.actor.uuid);
  // The fight's opponents are listed even when the player cannot open their sheets, by the names the fight shows;
  // a hidden combatant stays off the list for a player, as in the other target pickers.
  const everyone = attackCharacterTargetChoices().filter(a => a.uuid !== actor.uuid),
    candidates = fighting.size
      ? observedAttackTargetChoices(actor).filter(row => fighting.has(row.uuid))
      : everyone.map(a => ({ uuid: a.uuid, name: coverFireTargetLabel(a) })),
    targets = candidates.filter(row => !coverFireTargetIssue(actor, item, globalThis.fromUuidSync?.(row.uuid))),
    targeted = [...(game.user?.targets ?? [])],
    // The attack dialog's own target comes first, then a single map target.
    selected =
      (input.targetActorUuid && targets.some(a => a.uuid === input.targetActorUuid) ? input.targetActorUuid : "") ||
      (targeted.length === 1 ? (targeted[0].actor?.uuid ?? "") : "");
  const chosen = await systemDialog.input({
    window: { title: loc`Cover Fire` },
    rejectClose: false,
    render: measureInto(actor),
    validate: async values => {
      const target = values.targetActorUuid ? await fromUuid(values.targetActorUuid) : null;
      if (values.targetActorUuid && !targets.some(row => row.uuid === target?.uuid))
        return {
          reason: loc`Choose a listed opponent or let the GC name an unlisted target.`,
          field: "targetActorUuid"
        };
      const reason = coverFireTargetIssue(actor, item, target, values, { requireFacts: true });
      return reason ? { reason, field: "distanceFeet" } : true;
    },
    content: optionsMarkup({
      intro: input.halfAction
        ? loc`A half action (Autofire Basics) and 5 shots. The opponent must not be in melee. Will save DC ${dc}.`
        : loc`A full action and 5 shots. The opponent must not be in melee. Will save DC ${dc}.`,
      fields: [
        {
          select: "targetActorUuid",
          label: loc`Opponent`,
          blank: loc`Not listed — the GC rolls the save`,
          selected,
          options: targets.map(a => [a.uuid, a.name])
        },
        {
          number: "distanceFeet",
          label: loc`Distance to this opponent (ft.)`,
          min: 0,
          value:
            selected === input.targetActorUuid && Number.isFinite(Number(input.distanceFeet)) ? input.distanceFeet : "",
          required: true
        },
        raw(
          `<label><input type="checkbox" name="targetNotInMelee" data-sc2-choice /> ${loc`Opponent is not in melee (when no map measurement is available)`}</label>`
        )
      ]
    })
  });
  if (!chosen) return null;
  const target = chosen.targetActorUuid ? await fromUuid(chosen.targetActorUuid) : null;
  if (
    chosen.targetActorUuid &&
    !observedAttackTargetChoices(actor).some(row => row.uuid === target?.uuid) &&
    fighting.size
  )
    return refuse(loc`Choose an opponent you can still see.`);
  const issue = coverFireTargetIssue(actor, item, target, chosen, { requireFacts: true });
  if (issue) return refuse(issue);
  const message = await post(
    actor,
    [
      loc`Cover Fire with ${esc(item.name)}${target ? loc` at ${esc(target.name)}` : ""}: 5 shots, Will DC ${dc}. Failure: the foe has –4 to attacks and skills for a round.` +
        " " +
        loc`Failing by 5+ lets the shooter spend a die on a final attack with it, no Aim (p.356).`
    ],
    {
      actorUuid: actor.uuid,
      checkKind: "coverFire",
      coverFire: {
        targetUuid: target?.uuid ?? "",
        targetName: target?.name ?? "",
        weaponUuid: item.uuid,
        dc,
        context: actor.participatingCombat?.started
          ? {
              id: actor.participatingCombat.id,
              round: actor.participatingCombat.round,
              turn: actor.participatingCombat.turn
            }
          : null
      }
    }
  );
  await spendWeaponShots(item, COVER_FIRE.shots);
  // The target's owner rolls from this durable request; a GC never rolls an online player's save on their behalf.
  return { fireAction: "coverFire", save: null, message };
}

export function coverFireSaveOf(message) {
  const fire = message?.flags?.spycraft2?.coverFire;
  if (!fire) return null;
  return (
    [...(game.messages ?? [])].find(candidate => {
      const check = candidate.flags?.spycraft2;
      return (
        !check?.superseded &&
        check?.actorUuid === fire.targetUuid &&
        check.hazardSave?.kind === "coverFire" &&
        check.hazardSave.coverFireUuid === message.uuid &&
        check.hazardSave.dc === fire.dc
      );
    }) ?? null
  );
}

const coverFirePlayer = target =>
  [...(game.users ?? [])]
    .filter(user => user.active && !user.isGM && target?.testUserPermission?.(user, "OWNER"))
    .sort(byUserId)[0];
const coverFireRolls = new Map();
export async function rollCoverFireSave(message) {
  const fire = message?.flags?.spycraft2?.coverFire,
    target = fire?.targetUuid ? await fromUuid(fire.targetUuid) : null;
  if (!target) return refuse(loc`The GC must choose the unlisted Cover Fire target and roll its Will save.`);
  const existing = coverFireSaveOf(message);
  if (existing) return existing;
  const player = coverFirePlayer(target);
  if (game.user?.isGM && player)
    return refuse(loc`${player.name} rolls ${target.name}'s Will save from the Cover Fire card.`);
  if (!target.isOwner) return askGC("coverFireSave", { messageUuid: message.uuid });
  if (!game.user?.isGM && player && player.id !== game.user.id)
    return refuse(loc`${player.name} is already responsible for this save.`);
  const key = message.uuid ?? message.id;
  if (coverFireRolls.has(key)) return coverFireRolls.get(key);
  const work = (async () => {
    try {
      return await target.rollSave("will", {
        askContext: true,
        hazardSave: {
          kind: "coverFire",
          label: loc`Cover Fire`,
          dc: fire.dc,
          coverFireUuid: message.uuid,
          attackerUuid: message.flags.spycraft2.actorUuid,
          attackerName: message.speaker?.alias ?? "",
          weaponUuid: fire.weaponUuid
        }
      });
    } catch (error) {
      const posted = coverFireSaveOf(message);
      if (posted) return posted;
      throw error;
    }
  })();
  coverFireRolls.set(key, work);
  try {
    return await work;
  } finally {
    coverFireRolls.delete(key);
  }
}

registerRelay("coverFireSave", {
  describe: () => loc`Roll the target's Will save against this Cover Fire?`,
  async run({ messageUuid, apply = false }, user) {
    const message = await fromUuid(messageUuid),
      fire = message?.flags?.spycraft2?.coverFire;
    const attacker = message?.flags?.spycraft2?.actorUuid ? await fromUuid(message.flags.spycraft2.actorUuid) : null;
    const target = fire?.targetUuid ? await fromUuid(fire.targetUuid) : null;
    if (
      !fire ||
      !attacker ||
      !target ||
      !(attacker.testUserPermission?.(user, "OWNER") || target.testUserPermission?.(user, "OWNER"))
    )
      throw new Refusal(loc`Only a participant's owner can request this Cover Fire save.`);
    const save = coverFireSaveOf(message);
    if (apply && save && !coverFirePlayer(target)) return resolveHazardSave(target, save);
    return rollCoverFireSave(message);
  }
});

export function coverFireResponseControls({ message, check, user = game.user }) {
  const fire = check?.coverFire;
  if (!fire?.targetUuid) return [];
  const target = globalThis.fromUuidSync?.(fire.targetUuid),
    save = coverFireSaveOf(message),
    player = coverFirePlayer(target);
  if (!target?.isOwner && !user?.isGM && !globalThis.fromUuidSync?.(check.actorUuid)?.isOwner) return [];
  if (!target) return [];
  if (save?.flags?.spycraft2?.hazardSave?.resolved) {
    const attacker = globalThis.fromUuidSync?.(check.actorUuid);
    if (
      !attacker?.isOwner ||
      !coverFireOutcome(fire.dc, save.flags.spycraft2.effectiveTotal).finalAttack ||
      triggerClaimUsed(attacker.flags?.spycraft2?.triggeredAttacks, "coverFire", save.uuid, null, attacker.uuid)
    )
      return [];
    const expired =
      fire.context &&
      (!attacker.participatingCombat?.started ||
        attacker.participatingCombat.id !== fire.context.id ||
        attacker.participatingCombat.round !== fire.context.round ||
        attacker.participatingCombat.turn !== fire.context.turn);
    return [
      {
        id: "coverFireFinal",
        key: "coverFireFinal",
        emphasis: "primary",
        placement: "card",
        label: loc`Final attack: ${fire.targetName} (1 action die)`,
        ...(expired
          ? { disabled: loc`This Cover Fire opportunity was on an earlier turn. Ask the GC to review it.` }
          : {}),
        run: () => takeCoverFireFinalAttack(message)
      }
    ];
  }
  const canRoll = target.isOwner && (!player || player.id === user?.id);
  const waiting = player && player.id !== user?.id;
  return [
    {
      id: "coverFireSave",
      key: "coverFireSave",
      emphasis: "primary",
      placement: "card",
      label: save
        ? loc`Apply Will save: ${fire.targetName}`
        : waiting
          ? loc`Waiting for ${player.name}'s Will save`
          : loc`Roll Will save: ${fire.targetName}`,
      ...(waiting ? { disabled: loc`The target's connected player rolls this save.` } : {}),
      ...(!target.isOwner && !gcAvailable()
        ? { disabled: loc`No GC is connected. This save remains on the card until the GC returns.` }
        : {}),
      run: () =>
        save
          ? canRoll
            ? resolveHazardSave(target, save)
            : askGC("coverFireSave", { messageUuid: message.uuid, apply: true })
          : rollCoverFireSave(message)
    }
  ];
}

export async function takeCoverFireFinalAttack(message, input = {}) {
  const fire = message?.flags?.spycraft2?.coverFire,
    save = coverFireSaveOf(message);
  const attacker = message?.flags?.spycraft2?.actorUuid ? await fromUuid(message.flags.spycraft2.actorUuid) : null;
  const target = fire?.targetUuid ? await fromUuid(fire.targetUuid) : null;
  const weapon = fire?.weaponUuid ? await fromUuid(fire.weaponUuid) : null;
  if (!attacker?.isOwner || !target || !weapon)
    throw new Refusal(loc`Use the original attacker's readied weapon and Cover Fire card.`);
  const evidence = JSON.stringify([
    save?.uuid,
    save?.flags?.spycraft2?.effectiveTotal,
    fire.dc,
    fire.targetUuid,
    fire.weaponUuid,
    fire.context
  ]);
  const validate = () => {
    const current = coverFireSaveOf(message),
      context = message.flags.spycraft2.coverFire;
    if (
      !current?.flags?.spycraft2?.hazardSave?.resolved ||
      !coverFireOutcome(context.dc, current.flags.spycraft2.effectiveTotal).finalAttack ||
      JSON.stringify([
        current.uuid,
        current.flags.spycraft2.effectiveTotal,
        context.dc,
        context.targetUuid,
        context.weaponUuid,
        context.context
      ]) !== evidence
    )
      throw new Refusal(
        loc`The original Will save must fail by at least 5 and have its result applied before this final attack.`
      );
    if (
      context.context &&
      (!attacker.participatingCombat?.started ||
        attacker.participatingCombat.id !== context.context.id ||
        attacker.participatingCombat.round !== context.context.round ||
        attacker.participatingCombat.turn !== context.context.turn)
    )
      throw new Refusal(loc`This Cover Fire opportunity is from an earlier turn. Ask the GC to review it.`);
    if (!attacker.participatingCombat?.started)
      throw new Refusal(loc`Start the attacker's combat before taking this final attack.`);
    if (
      !finalWeaponReady(weapon) ||
      attacker.items.get(weapon.id)?.uuid !== weapon.uuid ||
      actorOutOfFight(attacker) ||
      actorOutOfFight(target)
    )
      throw new Refusal(loc`The original weapon must be readied and both characters must still be able to act.`);
  };
  validate();
  if (triggerClaimUsed(attacker.flags?.spycraft2?.triggeredAttacks, "coverFire", save.uuid, null, attacker.uuid))
    throw new Refusal(loc`This Cover Fire save has already supplied a final attack or needs GC review.`);
  if (input.aimed) throw new Refusal(loc`A Cover Fire final attack cannot use Aim (p.356).`);
  const options = {
    ...finalAttackOptions({ ...input, targetActorUuid: target.uuid, aimed: false }),
    targetActorUuid: target.uuid,
    aimed: false,
    askContext: input.askContext !== false
  };
  const receipt = {
    id: foundry.utils.randomID(),
    source: "coverFire",
    name: loc`Cover Fire final attack`,
    triggerMessageUuid: save.uuid,
    coverFireUuid: message.uuid,
    opponentUuid: target.uuid,
    weaponId: weapon.id,
    weaponUuid: weapon.uuid,
    combatId: fire.context?.id ?? null,
    round: fire.context?.round ?? null
  };
  return limitedFinalAttack(attacker, "finalAttackRound", {
    weaponId: weapon.id,
    options,
    receipt,
    // The save, its result and both characters are checked with their own refusals before the attack posts.
    check: validate,
    changed: () => false,
    changedMessage: loc`The round's final attack changed before this Cover Fire attack posted. Review it again.`,
    around: post =>
      attacker.type === "npc"
        ? spendGCDice(1, post, { purpose: loc`Cover Fire final attack`, messageUuid: message.uuid })
        : post(),
    useOptions: {
      additionalCost: attacker.type === "npc" ? 0 : 1,
      additionalBenefitCount: attacker.type === "npc" ? 0 : 1,
      messages: [message, save]
    }
  });
}

export function validateCoverFireFinalOptions(options) {
  if (options?.finalAttack?.source !== "coverFire") return;
  const context = options.attackContext ?? options;
  if (context.aimed) throw new Refusal(loc`A Cover Fire final attack cannot use Aim (p.356).`);
  if (context.targetActorUuid !== options.finalAttack.opponentUuid)
    throw new Refusal(loc`The Cover Fire final attack must target the opponent who failed the Will save.`);
}

export function pendingCoverFire(actor) {
  for (const message of game.messages ?? []) {
    const check = message.flags?.spycraft2,
      fire = check?.coverFire;
    if (
      !fire?.targetUuid ||
      check.actorUuid !== actor?.uuid ||
      (fire.context?.id && fire.context.id !== actor.participatingCombat?.id)
    )
      continue;
    const save = coverFireSaveOf(message);
    if (!save?.flags?.spycraft2?.hazardSave?.resolved)
      return save ? loc`Will save to apply: ${fire.targetName}` : loc`Will save pending: ${fire.targetName}`;
  }
  return "";
}

async function syncCoverFireRequest(save) {
  if (!isLeadGM()) return;
  const check = save?.flags?.spycraft2,
    sourceUuid = check?.hazardSave?.coverFireUuid;
  if (!sourceUuid) return;
  const source = await fromUuid(sourceUuid),
    fire = source?.flags?.spycraft2?.coverFire;
  if (!fire || coverFireSaveOf(source)?.uuid !== save.uuid) return;
  const resolved = check.hazardSave.resolved === true;
  if (fire.saveUuid === save.uuid && fire.saveResolved === resolved) return;
  await source.update({
    "flags.spycraft2.coverFire": {
      ...fire,
      saveUuid: save.uuid,
      saveResolved: resolved,
      ...(resolved ? { outcome: coverFireOutcome(fire.dc, check.effectiveTotal) } : {})
    }
  });
}
globalThis.Hooks?.on?.("createChatMessage", save => syncCoverFireRequest(save).catch(() => null));
globalThis.Hooks?.on?.("updateChatMessage", save => syncCoverFireRequest(save).catch(() => null));
globalThis.Hooks?.on?.("ready", () => {
  if (isLeadGM()) for (const save of game.messages ?? []) syncCoverFireRequest(save).catch(() => null);
});

export { suppressiveFire } from "./suppressive-fire.mjs";

/* -------------------------------------------- */
/*  Counting hits                                */
/* -------------------------------------------- */

/** Ask the target's Defense (or the targets', for a Strafe) and report how many shots hit. */
export async function countFireActionHits(message) {
  const check = message.flags?.spycraft2,
    action = check?.attackContext?.fireAction;
  if (!action || check.coverAwaiting || check.attackResolution?.hitsCover || check.attackResolution?.hit === false)
    return null;
  const total = check.effectiveTotal,
    feats = fromUuidSync(check.actorUuid)?.system?.activeFeatNames ?? [],
    supreme = feats.includes("Autofire Supremacy");
  if (action.action === "strafe") {
    if (check.attackContext.strafeChain) return resolveStrafe(message);
    const input = await systemDialog.input({
      window: { title: loc`Strafe: targets in order` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Attack result ${total}. Enter each target's Defense from one end of the chain to the other, separated by commas.`}</p><label>${loc`Defenses`} <input name="defenses" placeholder="14, 16, 13" required /></label></div>`
    });
    if (!input) return null;
    const defenses = String(input.defenses)
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (!defenses.length || defenses.some(d => !Number.isFinite(d) || d < 0) || defenses.length > action.squares)
      return refuse(loc`Enter up to ${action.squares} Defense values, each 0 or more.`);
    const results = strafeHits(total, defenses, { step: supreme ? 1 : 2 });
    return post(fromUuidSync(check.actorUuid), [
      loc`Strafe, result ${total}:`,
      ...results.map(r =>
        r.hit
          ? loc`Target ${r.index + 1}: Defense ${r.defense} (${r.raised} with the strafe bonus) — hit.`
          : loc`Target ${r.index + 1}: Defense ${r.defense} (${r.raised} with the strafe bonus) — miss.`
      ),
      loc`Each target hit takes the weapon's standard damage.`
    ]);
  }
  const input = await systemDialog.input({
    window: {
      title: ["burst", "twoShotBurst"].includes(action.action)
        ? loc`Burst: shots that hit`
        : loc`Autofire: shots that hit`
    },
    rejectClose: false,
    content: `<div class="spycraft2-roll-options"><p>${loc`Attack result ${total}.`}</p><label>${loc`Target's Defense`} <input type="number" name="defense" min="0" step="1" required /></label></div>`
  });
  if (!input) return null;
  const defense = Number(input.defense);
  if (!Number.isFinite(defense)) return null;
  if (defense < 0) return refuse(loc`Defense cannot be negative.`);
  const hits =
    action.action === "burst"
      ? burstHits(total, defense)
      : action.action === "twoShotBurst"
        ? burstHits(total, defense, 2)
        : autofireHits(total, defense, action.volleys, { perPoints: supreme ? 3 : 4 });
  return post(fromUuidSync(check.actorUuid), [
    hits
      ? loc`${action.action === "autofire" ? loc`Autofire` : loc`Burst`}: result ${total} against Defense ${defense} — ${hits} ${countNoun(hits, loc`shot`, loc`shots`)} hit. Roll damage once for each; a critical hit sends only the first to wounds.`
      : loc`${action.action === "autofire" ? loc`Autofire` : loc`Burst`}: result ${total} against Defense ${defense} — a miss.`
  ]);
}

rollPipeline.register({
  id: "fireActionControl",
  kinds: ["attack", "coverFire"],
  order: 9750,
  validate: ({ options }) => validateCoverFireFinalOptions(options),
  chatControls({ message, check, actor }) {
    if (check.coverFire) return coverFireResponseControls({ message, check });
    const controls = [];
    const action = check.attackContext?.fireAction;
    if (
      action &&
      ["burst", "twoShotBurst", "autofire", "strafe"].includes(action.action) &&
      check.strafeResult?.hits?.length !== 0 &&
      !check.superseded &&
      // Cover has its own saved per-shot review; counting again would invent a second target result.
      !check.coverAwaiting &&
      !check.attackResolution?.hitsCover &&
      // A settled miss has no shots to count.
      check.attackResolution?.hit !== false
    )
      controls.push({ label: loc`Count the shots that hit`, run: () => countFireActionHits(message) });
    if (check.attackContext?.pummel && !check.superseded) {
      const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
      if (weapon)
        controls.push({
          label: loc`Roll Pummel damage`,
          run: () => actor.rollDamage(weapon, { pummel: true, includeSneakAttack: false })
        });
    }
    return controls.length ? controls : null;
  }
});

/* -------------------------------------------- */
/*  Blast                                        */
/* -------------------------------------------- */

/** Post how a rolled blast tapers with distance. */
export async function postBlastProfile(message) {
  const check = message.flags?.spycraft2,
    total = check?.effectiveTotal ?? message.rolls?.[0]?.total;
  if (!Number.isFinite(total)) return null;
  const increment = blastIncrementFeet(check.weaponQualities),
    rows = blastProfile(total, increment);
  return post(fromUuidSync(check.actorUuid), [
    loc`Blast, ${total} damage at Ground Zero, increment ${increment} ft. (p.343):`,
    ...rows.map(row =>
      row.increment === 0
        ? loc`Ground Zero (within ${row.toFeet} ft.): ${row.damage}`
        : loc`${row.fromFeet}–${row.toFeet} ft.: ${row.damage}`
    ),
    loc`Blast goes straight out and is stopped by cover that makes its Damage save.`
  ]);
}

rollPipeline.register({
  id: "blastControl",
  kinds: ["damage"],
  order: 9760,
  chatControls({ message, check }) {
    if (!/\bBLS\b/.test(check.weaponQualities ?? "")) return null;
    return [{ label: loc`Blast damage by distance`, run: () => postBlastProfile(message) }];
  }
});

/* -------------------------------------------- */
/*  Grapple                                      */
/* -------------------------------------------- */

const grappleTargeted = () => {
  const targeted = [...(game.user?.targets ?? [])];
  return targeted.length === 1 ? (targeted[0].actor?.uuid ?? "") : "";
};

function grappleParticipantTokenUuid(who, { preferTarget = false } = {}) {
  if (!who) return "";
  if (who.token?.uuid) return who.token.uuid;
  if (preferTarget) {
    const target = targetedToken();
    if (target?.actor?.uuid === who.uuid && target.document?.uuid) return target.document.uuid;
  }
  return actorToken(who)?.document?.uuid ?? "";
}

/** The conditions a grapple can set or clear on a character the player does not own. */
const GRAPPLE_CONDITIONS = ["held", "pinned", "sprawled", "prone", "mute", "vulnerable", "flat-footed"];

registerRelay("grappleCondition", {
  async describe({ actorUuid, id, active }, user) {
    const who = actorUuid ? await fromUuid(actorUuid) : null;
    if (!who) throw new Refusal(loc`That character is no longer there.`);
    if (!GRAPPLE_CONDITIONS.includes(id)) throw new Refusal(loc`A grapple cannot change that condition.`);
    return active
      ? loc`${esc(user.name)}'s grapple makes ${esc(who.name)} ${esc(id)}. Allow it?`
      : loc`${esc(user.name)}'s grapple ends ${esc(who.name)}'s ${esc(id)} condition. Allow it?`;
  },
  async run({ actorUuid, id, active, label }) {
    const who = actorUuid ? await fromUuid(actorUuid) : null;
    if (!who || !GRAPPLE_CONDITIONS.includes(id)) throw new Refusal(loc`A grapple cannot change that condition.`);
    // The label is free text from the player's client: keep it only when it is a short plain name.
    const plain = typeof label === "string" && /^[\p{L}\p{N} '’-]{1,60}$/u.test(label) ? label : id;
    await withUndo([who], loc`Grapple: ${who.name} ${plain}`, () =>
      setConditionStatus(who, id, active === true, { label: plain })
    );
    return true;
  }
});

/**
 * Set or clear a grapple condition: directly on a character this user owns, otherwise through the GC's client.
 * @returns {Promise<string>} the line that reports it
 */
async function changeGrappleCondition(who, id, active, label) {
  const name = esc(who?.name ?? loc`The other character`);
  if (!who) return active ? loc`${name}: set ${label} by hand.` : loc`${name}: clear ${label} by hand.`;
  try {
    if (who.isOwner)
      await withUndo([who], loc`Grapple: ${who.name} ${label}`, () => setConditionStatus(who, id, active, { label }));
    else if (gcAvailable()) await askGC("grappleCondition", { actorUuid: who.uuid, id, active, label });
    else return active ? loc`${name}: set ${label} by hand.` : loc`${name}: clear ${label} by hand.`;
    return active ? loc`${name} is now ${label.toLowerCase()}.` : loc`${name} is no longer ${label.toLowerCase()}.`;
  } catch (error) {
    return loc`${name}: ${label} could not be changed (${esc(error.message)}).`;
  }
}

/** Set the conditions an opening grapple check brings (p.356); the GC sets them on characters this user does not own. */
async function grappleConditions(actor, input, outcome) {
  if (!input.opening || outcome.winner === "tie") return [];
  const opponent = input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
  const set = (who, id, label) => changeGrappleCondition(who, id, true, label);
  // Both wrestlers are vulnerable while the hold lasts: the held opponent through Held, the grappler directly (p.356).
  if (outcome.winner === "actor")
    return [
      await set(opponent, "held", loc`Held`),
      await set(actor, "vulnerable", loc`Vulnerable`),
      loc`Clear Vulnerable from ${esc(characterName(actor))} when the grapple ends.`
    ];
  const decisive = input.opponentCritical === true || input.criticalFailure === true;
  return [decisive ? await set(actor, "sprawled", loc`Sprawled`) : await set(actor, "flat-footed", loc`Flat-footed`)];
}

const CONDITION_LABELS = () => ({
  held: loc`Held`,
  pinned: loc`Pinned`,
  sprawled: loc`Sprawled`,
  prone: loc`Prone`,
  mute: loc`Mute`
});

/**
 * Let the winner of a grapple check take the benefits it earned, and change the conditions they bring on the
 * characters this user owns. `input.benefits` (a list of benefit ids) skips the dialog.
 */
async function grappleBenefitsChosen(actor, input, outcome) {
  if (!outcome.benefits || outcome.winner === "tie") return [];
  const opponent = input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
  const winner = outcome.winner === "actor" ? actor : opponent,
    loser = outcome.winner === "actor" ? opponent : actor;
  let chosen = input.benefits,
    recipientUuids = input.benefitRecipients ?? [];
  if (!Array.isArray(chosen)) {
    const list = GRAPPLE_BENEFITS.filter(benefit => animalGrappleBenefitAllowed(winner?.system, benefit.id))
      .map(benefit => {
        const [name, summary] = grappleBenefitText(benefit.id);
        return `<option value="${benefit.id}">${esc(name)} — ${esc(summary)}</option>`;
      })
      .join("");
    const recipients = attackCharacterTargetChoices()
      .filter(a => a.uuid !== winner?.uuid && (a.statuses?.has("held") || a.statuses?.has("pinned")))
      .map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`)
      .join("");
    const picked = await systemDialog.input({
      position: { width: 520, height: 600 },
      window: {
        title: loc`${winner?.name ?? loc`The opponent`}: ${outcome.benefits} ${countNoun(outcome.benefits, loc`grapple benefit`, loc`grapple benefits`)}`
      },
      rejectClose: false,
      ok: { label: loc`Take` },
      content: optionsMarkup({
        fields: [
          raw(
            winner?.system?.npcType === "animal"
              ? `<p class="hint">${loc`Animal Grapple damage is unarmed. Equipment, gear manipulation and second opponents are unavailable (p.445).`}</p>`
              : ""
          ),
          raw(
            Array.from(
              { length: outcome.benefits },
              (_, index) =>
                `<label>${loc`Benefit ${index + 1}`} <select name="benefit${index}"><option value="">${loc`Decide later`}</option>${list}</select></label>`
            ).join("")
          ),
          raw(`<details><summary>`),
          raw(loc`Help another participant`),
          raw(`</summary><p class="hint">`),
          raw(
            loc`Break Pin and Escape Hold can help another character in this grapple. Other benefits use the winner and opponent.`
          ),
          raw(`</p>`),
          raw(
            Array.from(
              { length: outcome.benefits },
              (_, index) =>
                `<label>${loc`Recipient for benefit ${index + 1}`} <select name="benefitRecipient${index}"><option value="">${esc(winner?.name ?? loc`The winner`)}</option>${recipients}</select></label>`
            ).join("")
          ),
          raw(`</details><p class="hint">`),
          raw(
            loc`The GC is asked for condition changes on a character you do not own. Equipment choices and movement need table review.`
          ),
          raw(`</p>`)
        ]
      })
    });
    if (!picked) return [];
    const slots = Array.from({ length: outcome.benefits }, (_, index) => index).filter(
      index => picked[`benefit${index}`]
    );
    chosen = slots.map(index => picked[`benefit${index}`]);
    recipientUuids = slots.map(index => picked[`benefitRecipient${index}`] || "");
  }
  if (!chosen.length) return [];
  if (chosen.length > outcome.benefits || chosen.some(id => !GRAPPLE_BENEFITS.some(b => b.id === id)))
    throw new Refusal(loc`Choose only the number of listed grapple benefits actually earned.`);
  const labels = CONDITION_LABELS(),
    lines = [
      loc`${esc(winner?.name ?? loc`The opponent`)} takes: ${chosen.map(id => esc(grappleBenefitText(id)[0])).join(", ")}.`
    ];
  if (!Array.isArray(recipientUuids) || recipientUuids.length > chosen.length)
    throw new Refusal(loc`Choose one recipient for each earned benefit.`);
  const recipients = await Promise.all(
    chosen.map(async (_id, index) => {
      const uuid = recipientUuids[index];
      if (!uuid || uuid === winner?.uuid) return winner;
      const recipient = await fromUuid(uuid);
      if (!recipient || !["agent", "npc"].includes(recipient.type))
        throw new Refusal(loc`Choose a character participating in this grapple.`);
      return recipient;
    })
  );
  const eligibility = grappleBenefitEligibility(chosen, {
    winnerSystem: winner?.system,
    winnerUuid: winner?.uuid,
    loserUuid: loser?.uuid,
    winnerStatuses: winner?.statuses ?? [],
    loserStatuses: loser?.statuses ?? [],
    recipients: recipients.map(a => ({ uuid: a?.uuid, statuses: a?.statuses ?? [] }))
  });
  await withUndo(
    [...new Set([winner, loser, ...recipients])].filter(who => who?.isOwner),
    loc`Grapple: ${characterName(actor)}`,
    async () => {
      for (const [index, id] of chosen.entries()) {
        const recipient = recipients[index];
        if (["breakPin", "escape"].includes(id))
          lines.push(loc`${esc(grappleBenefitText(id)[0])}: ${esc(recipient?.name ?? loc`The winner`)}.`);
        for (const change of grappleBenefitChanges([id])) {
          const who = change.side === "winner" ? (["breakPin", "escape"].includes(id) ? recipient : winner) : loser,
            label = labels[change.id] ?? change.id;
          if (!change.active && who && !who.statuses?.has(change.id)) continue;
          lines.push(await changeGrappleCondition(who, change.id, change.active, label));
        }
        if (id === "escape")
          lines.push(
            loc`${esc(recipient?.name ?? loc`The freed participant`)} must at once make a Standard Move of 5 ft. or more, up to Speed. The GC reviews other holds, exits in Initiative order and Vulnerable ending (p.357).`
          );
      }
    }
  );
  const strength = winner?.system?.abilities?.str?.mod;
  for (const id of chosen) {
    if (id === "sprawl")
      lines.push(
        Number.isFinite(strength)
          ? loc`Sprawl Opponent damage: 1d4 + (${strength}) subdual, before defenses; roll and apply this benefit once.`
          : loc`Sprawl Opponent: verify Strength, then roll 1d4 + Strength subdual damage before defenses.`
      );
    else if (id === "throw")
      lines.push(
        Number.isFinite(strength)
          ? loc`Throw damage: standard unarmed damage + ${Math.max(1, strength)} additional damage before defenses. The extra Strength bonus has a minimum of +1; use an empty adjacent destination.`
          : loc`Throw: verify standard unarmed damage and add the Strength bonus again, at least +1, before defenses. Use an empty adjacent destination.`
      );
    else if (["injure", "useWeapon"].includes(id))
      lines.push(
        loc`Roll the chosen weapon or unarmed damage once for this benefit and apply it before defenses. A lethal/subdual switch penalty goes on the Athletics check.`
      );
  }
  return { lines, chosen, winner, loser, eligibility };
}

/** Settle one opposed grapple check and list the benefits the winner may choose from. */
const GRAPPLE_CARD_CHECKS = ["grapple", "restraint-escape"];

/** Recent check cards a grapple can be settled from: this character's Grapple checks, and everyone else's results. */
function grappleCards(actor) {
  const rows = recentResults().filter(row => row.check),
    grappleFirst = (a, b) => Number(b.check.checkId === "grapple") - Number(a.check.checkId === "grapple");
  return {
    // Only this character's Grapple or escape checks, so a later Climb or Jump is never the default.
    mine: rows.filter(row => row.check.actorUuid === actor.uuid && GRAPPLE_CARD_CHECKS.includes(row.check.checkId)),
    theirs: rows.filter(row => row.check.actorUuid !== actor.uuid).sort(grappleFirst)
  };
}

const cardOption = row =>
  `<option value="${esc(row.uuid)}">${esc(row.name)} — ${row.total}${row.title ? ` (${esc(row.title)})` : ""}</option>`;

/**
 * Fill the totals, criticals and opponent from the picked check cards (U7). A card's total already holds its Size
 * bonus (p.357), so the bonus is reported, never added again. Typed fields stand in for a side with no card.
 */
export function grappleInputFromCards(input, rows) {
  const card = uuid => (uuid ? rows.find(row => row.uuid === uuid) : null),
    // The character's own card must be a Grapple or escape check; any other result is left for the typed total.
    found = card(input.cardUuid),
    mine = GRAPPLE_CARD_CHECKS.includes(found?.check?.checkId) ? found : null,
    theirs = card(input.opponentCardUuid),
    own = grappleCardFacts(mine?.check),
    other = grappleCardFacts(theirs?.check);
  const typed = value => (value === "" || value === null || value === undefined ? NaN : Number(value));
  return {
    ...input,
    total: own ? own.total : typed(input.total),
    opponentTotal: other ? other.total : typed(input.opponentTotal),
    critical: own ? own.critical : input.critical === true,
    criticalFailure: own ? own.criticalFailure : input.criticalFailure === true,
    opponentCritical: other ? other.critical : input.opponentCritical === true,
    opponentCriticalFailure: other ? other.criticalFailure : input.opponentCriticalFailure === true,
    opponentUuid: input.opponentUuid || theirs?.check?.actorUuid || "",
    sizeDifference: Number(input.sizeDifference) || 0,
    cardSizeBonus: own || other ? Math.max(own?.sizeBonus ?? 0, other?.sizeBonus ?? 0) : null,
    convertDamage: own ? own.convertDamage : input.convertDamage === true,
    opponentConvertDamage: other ? other.convertDamage : input.opponentConvertDamage === true
  };
}

export async function settleGrapple(actor, options = {}) {
  if (!actor?.isOwner) return null;
  let input = options;
  if (input.total === undefined && !input.cardUuid && !input.opponentCardUuid) {
    const cards = grappleCards(actor);
    input = await systemDialog.input({
      window: { title: loc`Grapple: settle the opposed check` },
      rejectClose: false,
      ok: { label: loc`Settle` },
      content: optionsMarkup({
        fields: [
          raw(
            `<label>${loc`Your Grapple check card`} <select name="cardUuid"><option value="">${loc`Enter result below`}</option>${cards.mine.map(cardOption).join("")}</select></label>`
          ),
          raw(
            `<label>${loc`Opponent check card`} <select name="opponentCardUuid"><option value="">${loc`Enter result below`}</option>${cards.theirs.map(cardOption).join("")}</select></label>`
          ),
          {
            note: loc`Both roll Athletics (Str) with the Grasp and Armor Check Penalty tags; the bigger one adds +4 per Size category of difference (p.356). Enter both results.`
          },
          raw(`<p class="hint">`),
          raw(recentResultsHint()),
          raw(`</p>`),
          raw(
            `<label>${loc`Opponent (to set conditions on a character you own)`} <select name="opponentUuid"><option value="">${loc`Not listed`}</option>${attackCharacterTargetChoices(
              { pick: true }
            )
              .filter(a => a.uuid !== actor.uuid)
              .map(
                a =>
                  `<option value="${esc(a.uuid)}"${a.uuid === grappleTargeted() ? " selected" : ""}>${esc(a.name)}</option>`
              )
              .join("")}</select></label>`
          ),
          {
            check: "joinExisting",
            label: loc`Join the selected opponent’s grapple with a full action instead of rolling (GC confirms Size limits)`
          },
          { check: "opening", label: loc`This check starts the grapple`, checked: true },
          { number: "total", label: loc`Your result`, step: 1 },
          { number: "opponentTotal", label: loc`Opponent's result`, step: 1 },
          { check: "critical", label: loc`Your critical success` },
          { check: "criticalFailure", label: loc`Your critical failure` },
          { check: "opponentCritical", label: loc`Opponent's critical success` },
          { check: "opponentCriticalFailure", label: loc`Opponent's critical failure` },
          {
            number: "sizeDifference",
            label: loc`Size difference when a participant has no logged Size (negative when smaller)`,
            min: -9,
            max: 9,
            step: 1,
            value: 0
          },
          { number: "heldOpponents", label: loc`Opponents I already hold`, min: 0, max: 2, step: 1, value: 0 },
          {
            check: "secondOpponentBenefit",
            label: loc`This opening uses an earned second-opponent benefit; my current opponent is held, not pinned, and my result includes the −4 Athletics penalty`
          },
          {
            number: "otherGrapplers",
            label: loc`Other characters already grappling this target`,
            min: 0,
            max: 7,
            step: 1,
            value: 0
          },
          {
            note: loc`Target smaller than you: at most 2 grapplers; same Size: 4; one Size larger: 8. The GC checks every participant when Sizes differ.`
          }
        ]
      })
    });
    if (!input) return null;
    input = {
      ...input,
      total: Number(input.total),
      opponentTotal: Number(input.opponentTotal),
      sizeDifference: Number(input.sizeDifference),
      otherGrapplers: Number(input.otherGrapplers ?? 0),
      heldOpponents: Number(input.heldOpponents ?? 0)
    };
  }
  if (input.joinExisting) {
    const opponent = input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
    if (!opponent || opponent.uuid === actor.uuid || !["agent", "npc"].includes(opponent.type))
      return refuseOrThrow(new Refusal(loc`Choose a participant in the existing grapple.`));
    return post(
      actor,
      [
        loc`${esc(characterName(actor))} spends a full action to join the grapple with ${esc(characterName(opponent))}. Confirm participation and Size limits with the GC.`
      ],
      {
        actorUuid: actor.uuid,
        checkKind: "grappleSettle",
        grappleEnter: {
          version: 1,
          joining: true,
          moverUuid: actor.uuid,
          targetUuid: opponent.uuid,
          moverTokenUuid: grappleParticipantTokenUuid(actor),
          targetTokenUuid: grappleParticipantTokenUuid(opponent, { preferTarget: true })
        }
      }
    );
  }
  if (input.cardUuid || input.opponentCardUuid)
    input = grappleInputFromCards(
      input,
      recentResults().filter(row => row.check)
    );
  let outcome, openingContext, pair;
  try {
    if (input.cardUuid && input.opponentCardUuid) {
      const first = globalThis.fromUuidSync?.(input.cardUuid),
        second = globalThis.fromUuidSync?.(input.opponentCardUuid);
      pair = (await import("./maneuver.mjs")).maneuverPair(first, second);
      if (
        pair &&
        (pair.action !== "grapple" ||
          first.flags.spycraft2.actorUuid !== actor.uuid ||
          second.flags.spycraft2.actorUuid !== input.opponentUuid)
      )
        throw new Refusal(loc`Choose the two Grapple checks for these participants.`);
    }
    if (input.opening) {
      const opponent = input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
      if (
        input.opponentUuid &&
        (!opponent || opponent.uuid === actor.uuid || !["agent", "npc"].includes(opponent.type))
      )
        throw new Refusal(loc`Choose the other current grapple participant.`);
      openingContext = grappleOpeningContext(actor.system, opponent?.system, input);
      input = { ...input, sizeDifference: openingContext.difference };
    }
    outcome = grappleOutcome(input);
    if (Array.isArray(input.benefits)) {
      const winner =
        outcome.winner === "actor" ? actor : input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
      validateAnimalGrapple(winner?.system, { benefits: input.benefits });
    }
    if (
      Array.isArray(input.benefits) &&
      (input.benefits.length > outcome.benefits || input.benefits.some(id => !GRAPPLE_BENEFITS.some(b => b.id === id)))
    )
      throw new Refusal(loc`Choose only the number of listed grapple benefits actually earned.`);
  } catch (error) {
    return refuseOrThrow(error);
  }
  const sizeBonus = input.cardSizeBonus ?? grappleSizeBonus(Math.abs(input.sizeDifference ?? 0));
  const winningSystem =
    outcome.winner === "actor"
      ? actor.system
      : input.opponentUuid
        ? (await fromUuid(input.opponentUuid))?.system
        : null;
  const selectableBenefits = GRAPPLE_BENEFITS.filter(benefit => animalGrappleBenefitAllowed(winningSystem, benefit.id));
  const benefits = outcome.benefits
    ? [
        loc`Grapple benefits to choose from:`,
        `<ul>${selectableBenefits
          .map(benefit => grappleBenefitText(benefit.id))
          .map(([name, summary]) => `<li><b>${esc(name)}</b> — ${esc(summary)}</li>`)
          .join("")}</ul>`
      ]
    : [];
  const tricks = grappleTrickLines(actor.system);
  if (tricks.length)
    benefits.push(loc`Your grapple tricks:`, `<ul>${tricks.map(line => `<li>${esc(line)}</li>`).join("")}</ul>`);
  // Winning an opening grapple puts the winner in the opponent's square (p.356); the card offers that step on the map.
  const opponentActor = input.opponentUuid ? await fromUuid(input.opponentUuid) : null;
  const entered =
    input.opening && !openingContext.secondOpponent && outcome.winner === "actor" && input.opponentUuid
      ? {
          actorUuid: actor.uuid,
          checkKind: "grappleSettle",
          grappleEnter: {
            version: 1,
            moverUuid: actor.uuid,
            targetUuid: input.opponentUuid,
            moverTokenUuid: grappleParticipantTokenUuid(actor),
            targetTokenUuid: grappleParticipantTokenUuid(opponentActor, { preferTarget: true })
          }
        }
      : null;
  await post(
    actor,
    [
      loc`Grapple: ${input.total} against ${input.opponentTotal}.`,
      openingContext
        ? openingContext.recorded
          ? loc`Opening Sizes: ${openingContext.size} against ${openingContext.otherSize}; adjacency confirmed.`
          : loc`Opening Size difference: ${openingContext.difference}; the GC confirmed unrecorded Sizes and adjacency.`
        : "",
      openingContext
        ? loc`This target has ${openingContext.grapplers} ${countNoun(openingContext.grapplers, loc`grappler`, loc`grapplers`)}, including this character, against a Size-based limit of ${openingContext.limit}.`
        : "",
      openingContext?.secondOpponent
        ? loc`Second-opponent benefit: the current opponent was held, not pinned, and the opposed Athletics result includes the −4 penalty.`
        : "",
      ...outcome.effects.map(esc),
      sizeBonus ? loc`Size: the bigger character's result includes +${sizeBonus}.` : "",
      ...benefits,
      ...(await withUndo(
        [actor, input.opponentUuid ? await fromUuid(input.opponentUuid) : null].filter(who => who?.isOwner),
        loc`Grapple: ${characterName(actor)}`,
        () => grappleConditions(actor, input, outcome)
      ))
    ],
    pair
      ? {
          ...entered,
          actorUuid: actor.uuid,
          checkKind: "grappleSettle",
          maneuverGroup: { ...pair, outcome: outcome.winner }
        }
      : entered
  );
  const taken = await grappleBenefitsChosen(actor, input, outcome);
  if (taken?.lines?.length)
    await post(
      actor,
      taken.lines,
      taken.winner && taken.loser
        ? {
            actorUuid: taken.winner.uuid,
            checkKind: "grappleBenefits",
            grappleBenefits: {
              version: 1,
              winnerUuid: taken.winner.uuid,
              loserUuid: taken.loser.uuid,
              winnerTokenUuid: grappleParticipantTokenUuid(taken.winner, {
                preferTarget: taken.winner.uuid !== actor.uuid
              }),
              loserTokenUuid: grappleParticipantTokenUuid(taken.loser, {
                preferTarget: taken.loser.uuid !== actor.uuid
              }),
              benefits: taken.chosen,
              eligibility: taken.eligibility
            }
          }
        : null
    );
  return outcome;
}

const POSTURE_LABELS = () => ({
  crouched: loc`Crouched`,
  prone: loc`Prone`,
  sprawled: loc`Sprawled`
});

/**
 * Shared Stand Up operation from crouched, prone or sprawled for both agents and NPCs (pp.353, 356, 360).
 * Costs 1 half action and applies flat-footed unless Rolling Basics makes it free and safe (p.187), with Undo.
 */
export async function standUp(actor, { locked = false, record = withUndo } = {}) {
  const plan = standUpPlan(actor);
  if (!plan.canStandUp) return null;
  const labels = POSTURE_LABELS();
  const name = esc(characterName(actor));
  const combat = actor?.participatingCombat;
  let cancelled = false;
  await record([actor], loc`Stand up: ${characterName(actor)}`, async () => {
    for (const condition of plan.fromPostures) {
      // The HUD already holds the actor lock. Do not re-enter the sheet's resource queue.
      if (!locked && typeof actor.setReviewedCondition === "function" && actor.type === "agent") {
        const res = await actor.setReviewedCondition(condition, { confirmed: true, active: false });
        if (res === null) {
          cancelled = true;
          return;
        }
      } else {
        await setConditionStatus(actor, condition, false, { label: labels[condition] ?? condition });
      }
    }
    if (plan.appliesFlatFooted) {
      await setConditionStatus(actor, "flat-footed", true, {
        label: loc`Flat-footed`,
        aliases: ["flatFooted"]
      });
      await actor.update?.({
        "flags.spycraft2.flatFootedSource": {
          source: "standUp",
          combatId: combat?.id ?? null,
          round: combat?.round ?? null,
          turn: combat?.turn ?? null
        }
      });
    }
    if (plan.actionCost === "half" && !locked) {
      await markActionSpent(actor, "half", { label: loc`Stand up` });
    }
  });
  if (cancelled) return null;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    flags: { spycraft2: { postureNote: true } },
    content: `<p>${
      plan.featExemption
        ? loc`${name} stands up (${plan.featExemption}: free action, not flat-footed, p.187).`
        : loc`${name} stands up (half action) and is flat-footed (p.360).`
    }</p>`
  });
  return {
    posture: null,
    actionSpent: plan.actionCost === "half" ? "half" : null,
    preserveFlatFooted: plan.appliesFlatFooted,
    plan
  };
}
