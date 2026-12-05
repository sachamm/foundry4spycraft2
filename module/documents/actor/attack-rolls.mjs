import { deletionEntry } from "../../rules/record-patch.mjs";
/** Attacks and damage. */
import { targetRoleCriticalRules, threatAgainstRole, targetRoleNote } from "../../rules/npc-qualities.mjs";
import { refuse, refuseStep } from "../../error-notices.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { actorUnableToAct, actorConditionContext } from "../../rules/condition-context.mjs";
import { actingCombatantFor } from "../../rules/action-budget.mjs";
import { trainedOnlyAttackReason } from "../../rules/trained-only.mjs";
import { laserWeapon } from "../../rules/damage-types.mjs";
import { snakeStrikeOpen } from "../../rules/snake-strike.mjs";
import { systemDialog, formValues } from "../../apps/dialog-theme.mjs";
import {
  enhanceAttackDialog,
  holdUntilValid,
  keepOnScreen,
  linkFireActionChoice,
  linkCalledShotArmor
} from "../../apps/attack-dialog-ux.mjs";
import { calledShotPlan, calledShotTargetArmor } from "../../rules/called-shot.mjs";
import { rollPipeline } from "../../rolls/index.mjs";
import { reachIncreaseFeet } from "../../rules/reach.mjs";
import { reachContextInput } from "../../apps/reach.mjs";
import { whirlingAttackProof } from "../../apps/whirling-stance.mjs";
import { grantedMeleeQuality, meleeTrickSourceFacts } from "../../rules/melee-tricks.mjs";
import { eligibleAttackDamageHits, makeAttackDamageProof } from "../../apps/attack-damage-benefits.mjs";
import { grippingAttackProof } from "../../rules/gripping-stance.mjs";
import { eligibleSideStanceHits, makeSideStanceDamageProof } from "../../apps/side-stance-damage.mjs";
import { combatStanceProof } from "../../rules/combat-stance.mjs";
import { missTrickSourceFacts } from "../../rules/miss-tricks.mjs";
import { validateCheapShotTarget } from "../../apps/cheap-shot.mjs";
import {
  completeCharacterTarget,
  validateCharacterTarget,
  attackCharacterTargetChoices,
  observedAttackTargetChoices
} from "../../apps/character-target.mjs";
import { validateFinalRoundReservation } from "../../rules/final-round.mjs";
import { cqbRangePlan, cqbRangedWeapon, recordedAttackDistance } from "../../rules/cqb.mjs";
import { damageTargetChoices, resolveDamageTarget, sneakAttackTargetSnapshot } from "../../apps/damage-target.mjs";
import { unnervingGrade, unnervingEligible, unnervingPlan } from "../../rules/unnerving.mjs";
import { hasSneakAttackSource, sneakAttackDamagePlan } from "../../rules/sneak-attack.mjs";
import { gameHunterAttack, cunningPlanEffect, flankingAttackEffects } from "../../rules/class-checks.mjs";
import { millionDollarSkillPlan } from "../../rules/sniper.mjs";
import { queueResources, isResourceLock } from "../../services/transactions.mjs";
import { specialistApplies } from "../../rules/weapon-specialist.mjs";
import { weaponDamage, cleanAndPolishedApplies } from "../../rules/gear.mjs";
import { askFollowUp } from "../../rolls/dialogs/follow-ups.mjs";
import { measuredShotFields } from "../../rolls/dialogs/attack.mjs";
import { aimMarked, attackActionCost } from "../../rules/combat-actions.mjs";
import { limitedAttackUse } from "../../rules/limited-tricks.mjs";
import { choiceKey, rememberChoices, restoreChoices } from "../../apps/remembered-choices.mjs";
import { measureInto, meleeReach } from "../../apps/map.mjs";
import { esc } from "../../html.mjs";
import { coverFire, suppressiveFire } from "../../apps/combat-actions.mjs";
import { characterReminders } from "../../rules/feat-reminders.mjs";
import { opportunistDamageSource, halvedFormula } from "../../rules/opportunist.mjs";
import { styleOverCaliberEligible, styleOverCaliberWeapon } from "../../rules/style-over-caliber.mjs";
import { kickDamageWeapon, unarmedWeapon } from "../../rules/kick.mjs";
import { inClosedStance } from "../../rules/boxing.mjs";
import { halvesSneakDamage } from "../../rules/unarmed-tricks.mjs";
import {
  spendWeaponShots,
  weaponAmmunition,
  weaponHasUnlimitedAmmunition,
  weaponShotsLeft
} from "../../apps/ammunition-use.mjs";
import { loc } from "../../i18n.mjs";
import { breakdownRows, weaponAttackBreakdown } from "../../rules/bonus-breakdown.mjs";
import { numberedName } from "../../rules/token-numbers.mjs";

/** Tell the GC alone what the target's villain role does to this attack. */
async function whisperTargetRole(role, threat) {
  try {
    await ChatMessage.create({
      speaker: { alias: loc`Game Control` },
      whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
      content: `<p>${foundry.utils.escapeHTML(targetRoleNote(role, threat))}</p>`
    });
  } catch {
    /* the note is a courtesy; the attack card already carries the rules */
  }
}

// A player's attack at a villain: the active GC's client tells the GC alone what the role does to it.
globalThis.Hooks?.on?.("createChatMessage", message => {
  const check = message?.flags?.spycraft2;
  const role = check?.checkKind === "attack" ? check.attackContext?.targetRole : null;
  if (!role || !globalThis.game?.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  if (!message.author || message.author.isGM) return;
  whisperTargetRole(role, check.threat ?? check.attackContext?.threat);
});

function calledShotArmorForTarget(uuid = "") {
  const marked = [...(globalThis.game?.user?.targets ?? [])];
  const selected = uuid
    ? (globalThis.fromUuidSync?.(uuid) ?? marked.find(token => token.actor?.uuid === uuid))
    : marked.length === 1
      ? marked[0]
      : null;
  return calledShotTargetArmor((selected?.actor ?? selected)?.system);
}

/** The beyond-Reach line for a GC's melee attack, measured from the map when its dialog opens, or "". */
function beyondReachAtOpen(actor, item, options, targetActorUuid = "") {
  return game.user?.isGM ? reachProblem(actor, item, options, targetActorUuid) : "";
}
/** The same Reach check for anyone: why the chosen (or map) target is beyond Reach, or "". */
function reachProblem(actor, item, options, targetActorUuid = "") {
  if (
    options.freeFinalAttack ||
    options.reachConfirmed === true ||
    !item.system?.isMelee ||
    cqbRangedWeapon(item.system)
  )
    return "";
  let extra = 0;
  try {
    extra = reachIncreaseFeet(item.system.qualities ?? "");
  } catch {
    /* a Reach quality that needs review adds nothing here */
  }
  // Dueling Basics' declared extra Reach counts here as it does at the final check.
  const reach = meleeReach(actor, 5 + extra + (options.duelingReach === true ? 5 : 0), targetActorUuid);
  return reach && !reach.within
    ? loc`${reach.targetName} is ${reach.distanceFeet} ft. away, beyond the ${reach.reachFeet} ft. Reach of ${item.name} (p.327).`
    : "";
}
const targetKey = () =>
  [...(game.user?.targets ?? [])]
    .map(token => token.id)
    .sort()
    .join(",");

/**
 * The measured-shot fields of the attack dialog (light, fog, mounts, bracing), read as the ranged dialog's own
 * rules read them. Only fields the dialog showed and the player changed from blank are passed on.
 */
function measuredShotInput(actor, item, needsCQB, input) {
  const names = measuredShotFields({ actor, item, needsCQB, options: {} });
  const entered = Object.fromEntries(
    Object.entries(input ?? {}).filter(([name, value]) => names.has(name) && value !== "" && value !== false)
  );
  if (!Object.keys(entered).length) return {};
  const read = rollPipeline.read({ dialog: "rangedAttack", actor, item }, { ...entered });
  return Object.fromEntries(Object.entries(read).filter(([name]) => names.has(name) && name in entered));
}

/**
 * The once-a-round use that lets this character fire Cover Fire as a half action (Autofire Basics, p.180), when it
 * is earned and not yet spent this round; otherwise "".
 */
function halfActionFireUse(actor, fireAction) {
  if (fireAction !== "coverFire" || !actor?.system?.activeFeatNames?.includes?.("Autofire Basics")) return "";
  const status = (actor.limitedUseStatus ?? []).find(spec => spec.id === "autofireBasics");
  return status && status.remaining > 0 && !status.counterReview ? "autofireBasics" : "";
}

/** A deliberate table exception before an off-turn attack can roll or spend ammunition. */
export async function reviewAttackTurn(actor, options = {}) {
  const combat = actor.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started || options.freeFinalAttack) return options;
  if (actingCombatantFor(combat)?.actor?.uuid === actor.uuid)
    return options.offTurnReview ? { ...options, offTurnReview: null } : options;
  const context = {
    combatUuid: combat.uuid,
    round: combat.round,
    turn: combat.turn,
    actingId: actingCombatantFor(combat)?.id
  };
  if (JSON.stringify(options.offTurnReview) === JSON.stringify(context)) return options;
  const allowed = await systemDialog.confirm({
    window: { title: loc`Attack outside your turn?` },
    content: `<p>${loc`This is not ${esc(actor.name)}'s turn or a triggered readied action. Continue only with GC permission.`}</p><p>${loc`This attack rolls and spends ammunition. Its card will show that it was outside your turn.`}</p>`,
    yes: { label: loc`GC allowed this attack` },
    no: { label: loc`Cancel` },
    defaultYes: false,
    rejectClose: false
  });
  if (!allowed) return null;
  if (actorUnableToAct(actor)) {
    refuse(loc`${actor.name} cannot attack while unable to act. Recover from the condition first.`);
    return null;
  }
  return { ...options, offTurnReview: context };
}

export const ActorAttackRolls = Base =>
  class ActorAttackRolls extends Base {
    async rollAttack(item, options = {}) {
      if (actorUnableToAct(this))
        return refuse(loc`${this.name} cannot attack while unable to act. Recover from the condition first.`);
      if (/\bTRO\b/.test(item?.system?.qualities ?? "")) {
        const training = this.weaponAttack(item, options);
        if (training?.trainedOnly?.trainedOnly && training.trained === false) return refuse(trainedOnlyAttackReason());
      }
      const errorState = weaponErrorState(item?.system);
      if (errorState) return refuse(loc`${item.name}: ${errorState.reason}`);
      options = await reviewAttackTurn(this, options);
      if (!options) return null;
      // Not blocked: drawing a weapon is the table's call. The player is reminded that it is still stowed.
      if (this.type === "agent" && item?.type === "weapon" && item.system?.equipped === false)
        globalThis.ui?.notifications?.info?.(
          loc`${item.name} is not equipped. The attack goes ahead; equip it on the Gear tab if it should be in hand.`
        );
      await validateCheapShotTarget(this, options.cheapShot, {
        targetUuid:
          options.characterTarget?.actorUuid ||
          options.targetActorUuid ||
          options.finalAttack?.opponentUuid ||
          options.finalAttack?.targetUuid
      });
      if (options.freeFinalAttack && options.disarm)
        throw new Error(loc`A final attack cannot combine with a Disarm action.`);
      if (
        options.freeFinalAttack &&
        (!(options.twoWeaponFinalAttack || options.finalAttack) || typeof options.validateFinalAttack !== "function")
      )
        throw new Error(loc`Use the final-attack control to reserve this opportunity.`);
      if (options.freeFinalAttack) {
        const reservation = this._finalAttackReservation,
          sourceValidator = options.validateFinalAttack;
        validateFinalRoundReservation(this, reservation);
        options = {
          ...options,
          finalAttackRound: { ...reservation.record, nauseated: reservation.nauseated },
          validateFinalAttack: async () => {
            validateFinalRoundReservation(this, reservation);
            await sourceValidator();
            validateFinalRoundReservation(this, reservation);
          }
        };
      }
      if (options.quickEntered && !options.askContext) {
        // Shift-click: the remembered and measured choices are read as if entered in the dialog.
        const { quickEntered, ...rest } = options;
        try {
          const quickCQB = cqbRangePlan(this.system, item.system, rest).active;
          options = {
            ...rest,
            // The light, fog and mount choices of the last dialog travel with the quick roll too.
            ...measuredShotInput(this, item, quickCQB, quickEntered),
            ...rollPipeline.read(
              { dialog: "attack", actor: this, item, needsCQB: quickCQB, entered: { ...quickEntered } },
              {}
            )
          };
        } catch (error) {
          // Something the roll needs could not be remembered or measured (for example the distance, with no
          // single target on the map): the dialog opens so it can be entered, instead of the click doing nothing.
          globalThis.ui?.notifications?.info(
            loc`${item.name}: the quick roll needs more detail (${error.message}) Opening the attack dialog.`
          );
          options = { ...rest, askContext: true };
        }
      }
      const storedAim = this.getFlag?.("spycraft2", "aim");
      const aimCombat = this.participatingCombat ?? game.combat;
      const mapTargets = [...(game.user?.targets ?? [])];
      const aimTarget =
        options.targetActorUuid ?? (mapTargets.length === 1 ? mapTargets[0].actor?.uuid : storedAim?.targetUuid);
      const automaticAim =
        options.aimed === undefined &&
        cqbRangedWeapon(item.system) &&
        !!aimTarget &&
        aimTarget !== this.uuid &&
        aimMarked(storedAim, aimCombat, aimTarget);
      if (automaticAim) options = { ...options, targetActorUuid: aimTarget, aimed: true };
      const initialCQB = cqbRangePlan(this.system, item.system, options);
      if (
        options.askContext ||
        (gameHunterAttack(this.system).earned && typeof options.targetAnimal !== "boolean") ||
        (initialCQB.active &&
          (!initialCQB.known ||
            (initialCQB.mastery && initialCQB.within && typeof options.targetOpponentConfirmed !== "boolean")))
      ) {
        const needsCQB = cqbRangePlan(this.system, item.system, options).active;
        // A GC's melee attack on a target beyond Reach is settled here, in the same dialog, not by a second one after.
        const beyond = beyondReachAtOpen(this, item, options),
          reachChecked =
            !!game.user?.isGM &&
            !options.freeFinalAttack &&
            options.reachConfirmed !== true &&
            !!item.system?.isMelee &&
            !cqbRangedWeapon(item.system),
          targetsAtOpen = targetKey();
        const input = await systemDialog.input({
          // The dialog names the attack it rolls, in its title and on its main button.
          window: { title: loc`${numberedName(this.name, this)}: ${item.name} attack` },
          position: { width: 560 },
          rejectClose: false,
          ok: { label: loc`Roll ${item.name} attack` },
          render: (event, dialog) => {
            restoreChoices(choiceKey("attack", this, item.id), dialog?.element ?? event?.target);
            measureInto(this, {
              melee: !cqbRangedWeapon(item.system),
              reachFeet: 5 + (reachIncreaseFeet(item.system.qualities ?? "") || 0)
            })(event, dialog);
            enhanceAttackDialog(event, dialog);
            // An entry the roll would refuse (a missing distance, say) keeps the dialog open with the reason in it,
            // so the choices made are not lost.
            const root = dialog?.element ?? event?.target;
            linkCalledShotArmor(root, calledShotArmorForTarget);
            // The main button names what it does: Cover and Suppressive Fire make no attack check.
            const fireSelect = root?.querySelector?.('select[name="fireAction"]'),
              okButton = root?.querySelector?.('button[data-action="ok"]');
            const okText =
              okButton?.querySelector?.(".sc2-button-content") ?? okButton?.querySelector?.("span") ?? okButton;
            const previewLine = document.createElement("p");
            previewLine.className = "hint sc2-attack-preview";
            previewLine.setAttribute("aria-live", "polite");
            root.querySelector(".sc2-attack-quick")?.append(previewLine);
            const relabel = () => {
              if (!okText) return;
              const action = fireSelect?.value;
              let modifier = "";
              if (!["coverFire", "suppressiveFire"].includes(action))
                try {
                  const values = formValues(root.querySelector("form"));
                  const read = rollPipeline.read(
                    { dialog: "attack", actor: this, item, needsCQB, entered: values },
                    {}
                  );
                  const preview = this.weaponAttack(item, {
                    ...options,
                    ...read,
                    ...measuredShotInput(this, item, needsCQB, values)
                  });
                  const net =
                    preview.total +
                    (Number(read.situationalModifier) || 0) -
                    (options.finalAttack?.source === "trip" ? 4 : 0);
                  if (Number.isFinite(net)) modifier = `${net >= 0 ? "+" : ""}${net}`;
                  previewLine.textContent = preview.blocked
                    ? preview.reason
                    : modifier
                      ? loc`Attack modifier ${modifier}`
                      : "";
                } catch (error) {
                  previewLine.textContent = error.message;
                }
              else previewLine.textContent = "";
              const text =
                action === "coverFire"
                  ? loc`Lay Cover Fire with ${item.name}`
                  : action === "suppressiveFire"
                    ? loc`Lay Suppressive Fire with ${item.name}`
                    : modifier
                      ? loc`Roll ${item.name} attack (${modifier})`
                      : loc`Roll ${item.name} attack`;
              okText.textContent = text;
              // Its accessible name and hover help say the same.
              for (const attribute of ["aria-label", "data-tooltip"])
                if (okButton?.hasAttribute?.(attribute)) okButton.setAttribute(attribute, text);
            };
            fireSelect?.addEventListener?.("change", relabel);
            root?.addEventListener("input", relabel);
            root?.addEventListener("change", relabel);
            relabel();
            // Aim ticked from an Aim taken at one target is unticked when another target is chosen in the dialog,
            // so its bonus never reaches a target it was not taken at (p.352).
            const aimBox = root?.querySelector?.('input[name="aimed"]'),
              aimFlag = this.getFlag?.("spycraft2", "aim"),
              aimFromFlag = !!aimBox && !!aimFlag && aimMarked(aimFlag, game.combat, "");
            const stillAimed = uuid => aimMarked(aimFlag, game.combat, uuid ?? "");
            let aimOptedOut = false;
            aimBox?.addEventListener("change", () => {
              aimOptedOut = !aimBox.checked;
            });
            root?.querySelector?.('[name="targetActorUuid"]')?.addEventListener("change", changed => {
              // Back on the target it was taken at, Aim is ticked again, unless the player unticked it themselves.
              if (aimFromFlag && aimBox) aimBox.checked = aimOptedOut ? false : stillAimed(changed.target.value);
              // The Reach line follows the target chosen, at once rather than at the next Roll.
              const confirm = root.querySelector("[data-beyond-reach]");
              if (!confirm) return;
              const dueling = !!root.querySelector('input[name="duelingReach"]')?.checked;
              const now =
                changed.target.value || dueling
                  ? beyondReachAtOpen(
                      this,
                      item,
                      { ...options, duelingReach: options.duelingReach === true || dueling },
                      changed.target.value
                    )
                  : beyond;
              // Attack anyway was a yes for one distant target; another target needs its own.
              const anyway = confirm.querySelector('input[name="beyondReach"]');
              if (anyway) anyway.checked = false;
              const wasHidden = confirm.hidden;
              confirm.hidden = !now;
              const text = confirm.querySelector("[data-beyond-text]");
              if (text && now) text.textContent = now;
              if (wasHidden && now) keepOnScreen(root.querySelector("form") ?? root);
            });
            holdUntilValid(root, raw => {
              // Number fields are read as numbers, as the dialog itself hands them back.
              const values = { ...raw };
              for (const control of root?.querySelectorAll?.('input[type="number"][name]') ?? [])
                if (typeof values[control.name] === "string")
                  values[control.name] = values[control.name].trim() === "" ? null : Number(values[control.name]);
              // Out of reach and not confirmed: the dialog says so rather than closing on nothing. The target chosen
              // in the dialog is the one measured, so picking another one there is checked too.
              const declared = {
                ...options,
                duelingReach:
                  options.duelingReach === true || values.duelingReach === true || values.duelingReach === "on"
              };
              const chosenBeyond =
                values.targetActorUuid || declared.duelingReach
                  ? beyondReachAtOpen(this, item, declared, values.targetActorUuid ?? "")
                  : beyond;
              const confirm = root?.querySelector?.("[data-beyond-reach]");
              if (confirm) {
                const wasHidden = confirm.hidden;
                confirm.hidden = !chosenBeyond;
                if (wasHidden && !confirm.hidden) keepOnScreen(root?.querySelector?.("form") ?? root);
                const text = confirm.querySelector("[data-beyond-text]");
                if (text && chosenBeyond) text.textContent = chosenBeyond;
              }
              if (chosenBeyond && values.beyondReach !== true && values.beyondReach !== "on")
                return loc`The target is out of reach: tick Attack anyway, or choose a target within reach.`;
              // A player is told in the dialog too, with what they chose kept; only the GC can go ahead anyway.
              if (!game.user?.isGM) {
                const far = reachProblem(this, item, declared, values.targetActorUuid ?? "");
                if (far) return loc`${far} Move closer first, or ask the GC.`;
              }
              const on = value => value === true || value === "on";
              // A box ticked by hand is held to the same target while an Aim taken at someone else still stands.
              const aimStands = aimFromFlag || (!!aimFlag?.targetUuid && stillAimed(""));
              if (aimStands && on(values.aimed) && values.targetActorUuid && !stillAimed(values.targetActorUuid))
                return aimFlag?.targetUuid && globalThis.fromUuidSync?.(aimFlag.targetUuid)?.name
                  ? loc`Aim was taken at ${globalThis.fromUuidSync(aimFlag.targetUuid).name}: untick Aim, or choose that target.`
                  : loc`Aim was taken at another target: untick Aim, or choose the target it was taken at.`;
              // A Called Shot the roll would refuse (no Aim, not adjacent) is said here, with the choices kept.
              const called = calledShotPlan(this.system, {
                calledShot: values.calledShot ?? "",
                calledShotHelmet: on(values.calledShotHelmet),
                calledShotAdjacent: on(values.calledShotAdjacent),
                attackAction: values.attackAction ?? "standard",
                ranged: cqbRangedWeapon(item.system),
                aimed: on(values.aimed),
                targetArmor: calledShotArmorForTarget(values.targetActorUuid ?? "")
              });
              if (called?.blocked) return called.reason;
              try {
                const measured = measuredShotInput(this, item, needsCQB, values);
                // A flank the roll would refuse (a ranged flanker beyond CQB range) is said here, choices kept.
                if (on(values.targetFlanked)) {
                  const flank = flankingAttackEffects(this.system, item.system, {
                    targetFlanked: true,
                    distanceFeet: measured.distanceFeet ?? values.distanceFeet ?? options.distanceFeet ?? null
                  });
                  if (flank.blocked) return flank.reason;
                }
                const read = rollPipeline.read({ dialog: "attack", actor: this, item, needsCQB, entered: values }, {});
                // A full-action fire (Autofire, Strafe, Cover Fire, Suppressive Fire) with less left of the player's
                // own turn is said here, choices kept, rather than after the dialog has closed.
                if (
                  Number.isFinite(options.turnHalfActionsLeft) &&
                  options.turnHalfActionsLeft < 2 &&
                  attackActionCost({ fireAction: read?.fireAction }) === "full" &&
                  !(options.turnHalfActionsLeft >= 1 && halfActionFireUse(this, read?.fireAction))
                )
                  return loc`This fire action takes a full action, and less is left this turn. Choose one attack, end your turn, or ask the GC.`;
                // A fire action the roll would refuse (no volley count, too few shots) is said here, choices kept.
                if (read?.fireAction && !["coverFire", "suppressiveFire"].includes(read.fireAction)) {
                  const ammunition = weaponAmmunition(item);
                  const preview = this.weaponAttack(item, {
                    ...options,
                    ...measured,
                    ...read,
                    ...(ammunition ? { shotsRemaining: ammunition.loaded } : {}),
                    ...(weaponHasUnlimitedAmmunition(item) ? { shotsRemaining: null } : {})
                  });
                  if (preview?.blocked) return preview.reason;
                }
                return null;
              } catch (error) {
                return error.message;
              }
            });
          },
          content:
            rollPipeline.dialog({
              dialog: "attack",
              actor: this,
              item,
              needsCQB,
              options: { attackAction: "standard", ...options }
            }) +
            // Drawn for every GC melee attack and shown when the measured target is beyond Reach, so a target
            // picked in the dialog can be confirmed too.
            (reachChecked
              ? `<label class="sc2-check" data-beyond-reach${beyond ? "" : " hidden"}><input type="checkbox" name="beyondReach" /> <span data-beyond-text>${foundry.utils.escapeHTML(beyond)}</span> ${loc`Attack anyway.`}</label>`
              : "")
        });
        if (!input) return null;
        if (input.beyondReach === true) options = { ...options, reachConfirmed: true };
        else if (beyond && !input.targetActorUuid) return null;
        // The dialog's own target choice stands; a target changed on the map while it was open is said, not used.
        if (targetKey() !== targetsAtOpen)
          ui.notifications?.info?.(
            loc`Your map target changed while the attack dialog was open; the attack uses the target chosen in the dialog.`
          );
        rememberChoices(choiceKey("attack", this, item.id), input);
        // What was entered, as roll options: each group of fields is read by the rule that owns it.
        options = {
          ...options,
          ...measuredShotInput(this, item, needsCQB, input),
          ...rollPipeline.read({ dialog: "attack", actor: this, item, needsCQB, entered: input }, {})
        };
      }
      // Cover Fire and Suppressive Fire, chosen in the attack dialog, take the action without an attack check.
      if (options.fireAction === "coverFire" || options.fireAction === "suppressiveFire") {
        // Both take a full action: refused before any shots are spent when less is left of the player's own turn.
        // Autofire Basics makes Cover Fire a half action once a round (p.180): the use is spent with the shots.
        const halfUse = halfActionFireUse(this, options.fireAction);
        // With a full action left the player chooses: spend the once-a-round use for a half action, or not.
        // Closing the question (Esc) cancels the Cover Fire, rather than choosing the full action.
        let useHalf = !!halfUse && options.turnHalfActionsLeft === 1;
        if (halfUse && !useHalf && Number.isFinite(options.turnHalfActionsLeft) && options.turnHalfActionsLeft >= 2) {
          const choice = await systemDialog.wait({
            window: { title: loc`Cover Fire` },
            content: `<p>${loc`Autofire Basics lets you take Cover Fire as a half action once a round. Use it now?`}</p>`,
            buttons: [
              { action: "half", label: loc`Half action (uses Autofire Basics)`, default: true },
              { action: "full", label: loc`Full action` }
            ],
            rejectClose: false
          });
          if (choice !== "half" && choice !== "full") return null;
          useHalf = choice === "half";
        }
        if (useHalf) {
          const left = weaponShotsLeft(item),
            fire = { ...options, halfAction: true, ...(left !== null ? { shotsRemaining: left } : {}) };
          return this.useLimitedAbility(
            halfUse,
            async () => {
              const result = await coverFire(this, item, fire);
              return result ? { ...result, halfAction: true } : null;
            },
            { workflow: "featFreeAction" }
          );
        }
        if (Number.isFinite(options.turnHalfActionsLeft) && options.turnHalfActionsLeft < 2) {
          return refuseStep(
            loc`${options.fireAction === "coverFire" ? loc`Cover Fire` : loc`Suppressive Fire`} takes a full action, and less is left this turn. End your turn, or ask the GC.`
          );
        }
        const left = weaponShotsLeft(item),
          fire = { ...options, ...(left !== null ? { shotsRemaining: left } : {}) };
        return options.fireAction === "coverFire" ? coverFire(this, item, fire) : suppressiveFire(this, item, fire);
      }
      if (
        options.disarm?.role !== "defender" &&
        reachIncreaseFeet(item.system.qualities ?? "") &&
        (typeof options.reachAdjacent !== "boolean" || options.reachGeometryConfirmed !== true)
      ) {
        const input = await askFollowUp(systemDialog, "reachGeometry", { actor: this, item, options });
        if (!input) return null;
        options = { ...options, ...reachContextInput(input) };
        if (typeof options.reachAdjacent !== "boolean" || options.reachGeometryConfirmed !== true)
          throw Error(loc`Confirm target adjacency and legal Reach geometry before this attack.`);
      }
      const completedTarget = await completeCharacterTarget(this, item.system, options, {
        prompt: !options.freeFinalAttack
      });
      if (!completedTarget) return null;
      options = completedTarget;
      const declaredTargetUuid = options.characterTarget?.actorUuid || options.targetActorUuid || null;
      const validateDeclaredTarget = () => {
        if (
          (options.characterTarget?.actorUuid || options.targetActorUuid || null) !== declaredTargetUuid ||
          (declaredTargetUuid &&
            !attackCharacterTargetChoices().some(a => a.uuid === declaredTargetUuid) &&
            // An ordinary attack may also name a token the attacker can see without being able to open its sheet.
            (options.characterTarget || !observedAttackTargetChoices(this).some(a => a.uuid === declaredTargetUuid)))
        )
          throw Error(loc`The explicitly selected attack target changed or is no longer an observed character.`);
      };
      validateDeclaredTarget();
      const calledArmor = options.calledShot ? calledShotArmorForTarget(declaredTargetUuid ?? "") : null;
      if (options.calledShot) options = { ...options, calledShotTargetArmor: calledArmor };
      let feintBonusProof = null,
        sideStanceProof = null;
      const feintContext = () => ({ ...options, feintBonusProof, sideStanceProof });
      const w = item.system;
      // Shots are counted: a fire action is limited by what the weapon holds, and the attack spends its shots.
      const ammunition = weaponAmmunition(item);
      if (ammunition) options = { ...options, shotsRemaining: ammunition.loaded };
      else if (weaponHasUnlimitedAmmunition(item)) options = { ...options, shotsRemaining: null };
      const atk = this.weaponAttack(item, feintContext());
      feintBonusProof = atk.feintBonus.attackBonus
        ? { ...atk.feintBonus, attemptId: foundry.utils.randomID() }
        : atk.feintBonus;
      sideStanceProof = atk.sideStance.dice
        ? { ...atk.sideStance, attemptId: foundry.utils.randomID() }
        : atk.sideStance;
      if (atk.blocked) return refuse(atk.reason);
      let limitedTrickUse = null;
      if (["vitalize", "hurricaneKick"].includes(atk.unarmedTrick?.key)) {
        if (atk.unarmedTrick.key === "vitalize" && options.vitalizeTeammateConfirmed !== true) {
          const confirmation = await systemDialog.input({
            window: { title: loc`Vitalize target` },
            rejectClose: false,
            content: `<div class="spycraft2-roll-options"><p>${loc`Vitalize is limited to one attempt per teammate per scene.`}</p><label><input name="confirmed" type="checkbox" required /> ${loc`The selected target is my teammate`}</label></div>`
          });
          if (!confirmation?.confirmed) return null;
          options = { ...options, vitalizeTeammateConfirmed: true };
        }
        limitedTrickUse = limitedAttackUse(this.system, this.usagePeriods, {
          ...options,
          unarmedTrick: atk.unarmedTrick.key
        });
        if (limitedTrickUse.kind === "vitalize" && limitedTrickUse.targetActorUuid === this.uuid)
          throw Error(loc`Vitalize targets a teammate rather than yourself.`);
        if (limitedTrickUse.kind === "hurricaneKick") {
          if (!this.participatingCombat?.started)
            throw Error(loc`Start this character's combat before declaring Hurricane Kick.`);
          if (
            limitedTrickUse.first &&
            !game.user?.isGM &&
            Number.isFinite(options.turnHalfActionsLeft) &&
            options.turnHalfActionsLeft < 2
          )
            return refuse(loc`The first Hurricane Kick attack requires the full action for all five Kicks.`);
        }
      }
      const attackUseRequests = [
        ...(limitedTrickUse?.uses ?? []),
        ...(options.cunningPlan ? [{ id: "cunningPlan", workflow: "cunningPlan" }] : []),
        ...(options.millionDollarSkill && options.allOrNothing
          ? [{ id: "allOrNothing", workflow: "allOrNothing" }]
          : [])
      ];
      // A melee attack only reaches an opponent within Reach (p.327). The map says when the target is further away:
      // a player is stopped, and the GC may go ahead after confirming.
      if (!atk.ranged && w.isMelee && !options.freeFinalAttack) {
        let extraReach = 0;
        try {
          extraReach = reachIncreaseFeet(w.qualities ?? "");
        } catch {
          /* a Reach quality that needs review adds nothing here */
        }
        // The target chosen in the dialog is the one measured; the map's target stands in without one.
        const reach = meleeReach(
          this,
          5 + extraReach + (options.duelingReach === true ? 5 : 0),
          options.characterTarget?.actorUuid || options.targetActorUuid || ""
        );
        if (reach && !reach.within) {
          const text = loc`${reach.targetName} is ${reach.distanceFeet} ft. away, beyond the ${reach.reachFeet} ft. Reach of ${item.name} (p.327).`;
          if (!game.user?.isGM) return refuse(loc`${text} Move closer first, or ask the GC.`);
          // A mob attack asks the GC once for the whole group, in its own dialog.
          const go =
            options.reachConfirmed === true ||
            (await systemDialog.confirm({
              window: { title: loc`Target beyond Reach` },
              rejectClose: false,
              // The attacker is named: a group attack asks once for each member.
              content: `<p>${esc(loc`${this.name}:`)} ${esc(text)}</p><p>${loc`Make this melee attack anyway?`}</p>`,
              yes: { label: loc`Attack anyway`, default: true },
              no: { label: loc`Cancel` }
            }));
          if (!go) return null;
        }
      }
      const shotsFired = ammunition ? (atk.fireAction?.shots ?? 1) : 0;
      if (shotsFired > (ammunition?.loaded ?? 0))
        return refuse(
          loc`${item.name} holds ${ammunition.loaded} shot(s) and this attack takes ${shotsFired}. Reload first.`
        );
      if (
        options.attackAction === "standard" &&
        atk.firearm &&
        atk.fireMode !== "single" &&
        atk.fireAction?.action !== "burst"
      )
        return refuse(loc`A Standard Attack requires Single-Shot mode, or a declared Burst.`);
      const meleeSnapshot = atk.meleeFire?.applies ? JSON.stringify(atk.meleeFire) : null;
      const trainedOnly = atk.trainedOnly ? { ...atk.trainedOnly, weaponId: item.id ?? item._id ?? null } : null;
      const quirky = atk.quirky ? { ...atk.quirky, weaponId: item.id ?? item._id ?? null } : null;
      const superiorAccuracy = atk.superiorAccuracy
        ? { ...atk.superiorAccuracy, weaponId: item.id ?? item._id ?? null }
        : null;
      const accurized = atk.accurized ? { ...atk.accurized, weaponId: item.id ?? item._id ?? null } : null;
      const finesseSnapshot = JSON.stringify({
        reach: atk.reach,
        whirling: atk.flanking?.whirling ?? null,
        meleeArmorPiercing: atk.meleeArmorPiercing.evidence,
        meleeTrick: meleeTrickSourceFacts(atk.meleeTrick),
        bullseye: atk.bullseye,
        meleeTradeoff: atk.meleeTradeoff,
        sideStance: atk.sideStance,
        feintBonus: atk.feintBonus,
        missTrickSources: missTrickSourceFacts(atk.missTrickSources),
        cheapShot: atk.cheapShot,
        quirky,
        superiorAccuracy,
        trainedOnly,
        accurized,
        increase: atk.finesseThreatIncrease ?? 0,
        cleaveThreat: atk.cleave?.threatIncrease ?? 0,
        ranged: atk.ranged,
        basic: atk.finesseBasic,
        massive: atk.massive
      });
      const validateAttackContext = async () => {
        validateDeclaredTarget();
        if (
          automaticAim &&
          options.aimed &&
          !aimMarked(
            this.getFlag?.("spycraft2", "aim"),
            this.participatingCombat ?? game.combat,
            options.targetActorUuid
          )
        )
          throw Error(loc`Aim changed during this attack. Check the target and roll again.`);
        if (
          options.calledShot &&
          JSON.stringify(calledShotArmorForTarget(declaredTargetUuid ?? "")) !== JSON.stringify(calledArmor)
        )
          throw Error(loc`The target’s worn armor changed during this attack. Review the Called Shot and roll again.`);
        await validateCharacterTarget(options.characterTarget);
        await options.validateAttackContext?.();
        await validateCharacterTarget(options.characterTarget);
        const current = item.id && this.items?.get ? this.items.get(item.id) : item;
        if (!current) throw new Error(loc`The attack weapon no longer exists.`);
        const preview = this.weaponAttack(current, feintContext());
        if (JSON.stringify(preview.campaignAttackPolicy) !== JSON.stringify(atk.campaignAttackPolicy))
          throw new Error(
            loc`The campaign attack modifiers changed during this attack. Review the active qualities and roll again.`
          );
        if (meleeSnapshot && JSON.stringify(preview.meleeFire) !== meleeSnapshot)
          throw new Error(loc`The ranged melee-fire circumstances or CQB waiver source changed during the attack.`);
        if (
          JSON.stringify({
            reach: preview.reach,
            whirling: preview.flanking?.whirling ?? null,
            meleeArmorPiercing: preview.meleeArmorPiercing.evidence,
            meleeTrick: meleeTrickSourceFacts(preview.meleeTrick),
            bullseye: preview.bullseye,
            meleeTradeoff: preview.meleeTradeoff,
            sideStance: preview.sideStance,
            feintBonus: preview.feintBonus,
            missTrickSources: missTrickSourceFacts(preview.missTrickSources),
            cheapShot: preview.cheapShot,
            quirky: preview.quirky ? { ...preview.quirky, weaponId: current.id ?? current._id ?? null } : null,
            superiorAccuracy: preview.superiorAccuracy
              ? { ...preview.superiorAccuracy, weaponId: current.id ?? current._id ?? null }
              : null,
            trainedOnly: preview.trainedOnly
              ? { ...preview.trainedOnly, weaponId: current.id ?? current._id ?? null }
              : null,
            accurized: preview.accurized ? { ...preview.accurized, weaponId: current.id ?? current._id ?? null } : null,
            increase: preview.finesseThreatIncrease ?? 0,
            cleaveThreat: preview.cleave?.threatIncrease ?? 0,
            ranged: preview.ranged,
            basic: preview.finesseBasic,
            massive: preview.massive
          }) !== finesseSnapshot
        )
          throw new Error(
            loc`The attack weapon, proficiency or Finesse threat source changed during the attack (including conditional weapon qualities and Cleave threat).`
          );
      };
      const cqbSnapshot = atk.cqbRange?.active ? JSON.stringify(atk.cqbRange) : null;
      const validateCQBRange = cqbSnapshot
        ? () => {
            const current = item.id && this.items?.get ? this.items.get(item.id) : item;
            if (!current || JSON.stringify(this.weaponAttack(current, feintContext()).cqbRange) !== cqbSnapshot)
              throw new Error(loc`CQB source, weapon or range changed during this attack.`);
          }
        : null;
      const millionDollar = !!options.millionDollarSkill;
      if (millionDollar) {
        const plan = millionDollarSkillPlan(this.system, w, options);
        if (plan.blocked) return refuse(plan.reason);
        if (options.oneInAMillion) return refuse(loc`Choose one attack roll-choice/declaration ability.`);
        if (!options.millionDollarSkillCommitted)
          return this.useLimitedAbility(
            "millionDollarSkill",
            () => {
              const current = item.id && this.items?.get ? this.items.get(item.id) : item;
              if (!current) throw new Error(loc`The chosen weapon was removed.`);
              const eligible = millionDollarSkillPlan(this.system, current.system, options),
                preview = this.weaponAttack(current, feintContext());
              if (
                eligible.blocked ||
                preview.blocked ||
                (options.attackAction === "standard" && preview.firearm && preview.fireMode !== "single")
              )
                throw new Error(eligible.reason || preview.reason || loc`The current attack no longer qualifies.`);
              return this.rollAttack(current, { ...options, millionDollarSkillCommitted: true });
            },
            {
              workflow: "millionDollarSkill",
              additionalUses: attackUseRequests
            }
          );
      }
      const cunning = millionDollar && options.cunningPlan ? cunningPlanEffect(this.system, atk.error) : null;

      const tripPenalty = options.finalAttack?.source === "trip" ? 4 : 0;
      // A modifier the GC calls for that no rule on the sheet covers, typed into the attack dialog.
      const situational = Math.trunc(Number(options.situationalModifier)) || 0;
      // A villain role on the declared target narrows the threat range and raises the critical's cost (pp.447-448).
      const targetRole = declaredTargetUuid
        ? targetRoleCriticalRules(globalThis.fromUuidSync?.(declaredTargetUuid)?.system)
        : null;
      const defenseTarget = declaredTargetUuid ? globalThis.fromUuidSync?.(declaredTargetUuid) : null;
      // On a player's own turn the time the declared attack takes is checked before the roll, once the firing mode
      // and training are known: a full action with less left is refused, and the GC can allow it from the Console.
      if (!game.user?.isGM) {
        const cost = attackActionCost({
          flags: {
            spycraft2: {
              attackContext: {
                fireAction: atk.fireAction ?? null,
                pummel: atk.pummel ?? null,
                disarm: atk.disarm?.active ? atk.disarm : null,
                trained: atk.trained
              }
            }
          }
        });
        // The sheet passes what is left of the player's own turn.
        if (cost === "full" && Number.isFinite(options.turnHalfActionsLeft) && options.turnHalfActionsLeft < 2) {
          return refuseStep(
            loc`This attack takes a full action, and less is left this turn. End your turn, or ask the GC.`
          );
        }
      }
      options = await reviewAttackTurn(this, options);
      if (!options) return null;
      const message = await this.rollCheck(
        "1d20 + @total",
        { total: atk.total - tripPenalty + situational },
        {
          planModifiers: atk.planModifiers,
          additionalUses: attackUseRequests,
          limitedTrickUse,
          breakdown: breakdownRows([
            ...weaponAttackBreakdown(atk),
            { label: loc`Trip final attack`, value: -tripPenalty },
            { label: loc`Situational modifier`, value: situational }
          ]),
          featReminders: options.featReminders,
          flavor: `${options.offTurnReview ? loc`Off-turn attack (GC permission confirmed): ` : ""}${game.i18n.localize("SPYCRAFT.Attack")}: ${foundry.utils.escapeHTML(item.name)}${tripPenalty ? loc` — Trip final attack −4` : ""}${situational ? loc` — situational modifier ${situational > 0 ? `+${situational}` : `−${-situational}`}` : ""}${atk.trained ? "" : ` — ${game.i18n.localize("SPYCRAFT.Weapon.Untrained")}`}${atk.notes ? `<br><small>${foundry.utils.escapeHTML(atk.notes)}</small>` : ""}`,
          strikingLease: options.strikingLease,
          tripFinalLease: options.tripFinalLease,
          validateCQBRange,
          finalAttackRound: options.finalAttackRound,
          finalAttack: options.finalAttack,
          twoWeaponFinalAttack: options.twoWeaponFinalAttack,
          validateFinalAttack: options.validateFinalAttack,
          validateAttackContext,
          threat: threatAgainstRole(atk.threat, targetRole),
          // A forward observer's relay is a hard ceiling, not a skill result cap (p.300).
          resultCeiling: atk.cap ?? null,
          error: cunning?.error ?? atk.error,
          cunningPlan: cunning ?? !!options.cunningPlan,
          chooseTwice: millionDollar,
          choiceSource: "Million Dollar Skill",
          choiceResourceId: millionDollar ? "millionDollarSkill" : "",
          oneInAMillion: !!options.oneInAMillion,
          allOrNothing: options.allOrNothing === true,
          checkKind: "attack",
          ability: atk.ability,
          weaponUuid: item.uuid,
          weaponProficiency: atk.proficiency ?? w.proficiency,
          meleeArmorPiercing: atk.meleeArmorPiercing.evidence,
          weaponQualities: atk.effectiveQualities ?? w.qualities,
          cleanAndPolished: cleanAndPolishedApplies(this.system, w),
          gearUuid: item.uuid,
          attackContext: {
            campaignAttackPolicy: atk.campaignAttackPolicy,
            ...(/\blaser\b/i.test(w.damage ?? "") ? { damageType: "laser" } : {}),
            ...(options.underwater === true ? { underwater: true } : {}),
            laser: laserWeapon(w),
            reach: atk.reach,
            reachAdjacent: options.reachAdjacent ?? null,
            reachGeometryConfirmed: options.reachGeometryConfirmed === true,
            meleeFeatTrick: atk.meleeTrick?.key ?? null,
            meleeTrick: atk.meleeTrick,
            bullseye: atk.bullseye,
            fireAction: atk.fireAction ?? null,
            pummel: atk.pummel ?? null,
            damageConversion: atk.damageConversion ?? null,
            kick: atk.kick ?? null,
            kickTrick: atk.kickTrick ?? null,
            doubleJab: atk.doubleJab ?? null,
            boxingTrick: atk.boxingTrick ?? null,
            brush: atk.brush ?? null,
            unarmedTrick: atk.unarmedTrick ?? null,
            duelingReach: atk.duelingReach ?? null,
            noQuarter: atk.noQuarter ?? null,
            tauntBonus: atk.tauntBonus ?? null,
            calledShot: atk.calledShot ?? null,
            bounce: atk.bounce ?? null,
            meleeTradeoff: atk.meleeTradeoff,
            grippingStance: grippingAttackProof(
              this.system,
              { ...w, id: item.id ?? item._id },
              { ranged: atk.ranged, hands: options.hands ?? w.useHands ?? 0 }
            ),
            sideStance: sideStanceProof,
            feintBonus: feintBonusProof,
            combatStance: combatStanceProof(this.system, { ranged: atk.ranged }),
            targetActorUuid: declaredTargetUuid,
            offTurnReview: options.offTurnReview ?? null,
            targetDefense:
              defenseTarget?.type === "agent" && Number.isFinite(defenseTarget.system?.abilities?.dex?.mod)
                ? { flatFooted: actorConditionContext(defenseTarget).flatFooted }
                : null,
            targetRole,
            // The threat number before any villain role, so Resolve can re-read the role of the actual target.
            baseThreat: atk.threat,
            missTrickSources: atk.missTrickSources,
            cheapShot: atk.cheapShot?.active ? atk.cheapShot : null,
            quirky,
            superiorAccuracy,
            trainedOnly,
            accurized,
            characterTarget: options.characterTarget ?? null,
            cleaveThreatIncrease: atk.cleave?.threatIncrease ?? 0,
            finesseBasic: atk.finesseBasic,
            massive: atk.massive,
            finesseThreatIncrease: atk.finesseThreatIncrease ?? 0,
            meleeFire: atk.meleeFire?.applies ? atk.meleeFire : null,
            cqbRange: atk.cqbRange?.active ? atk.cqbRange : null,
            disarm: atk.disarm?.active ? atk.disarm : null,
            targetPinnedAdjacent: options.targetPinnedAdjacent === true,
            pinnedTargetBonus: atk.pinnedTargetBonus,
            targetProneNonAdjacent: options.targetProneNonAdjacent === true,
            targetCrouchedNonAdjacent: options.targetCrouchedNonAdjacent === true,
            targetPosturePenalty: atk.targetPosturePenalty,
            sensoryConditions: atk.sensoryConditions,
            mortarOperation: atk.mortarOperation,
            launcherOperation: atk.launcherOperation,
            conditionAttackPenalty: atk.conditionAttackPenalty,
            twoWeaponWaiver: atk.twoWeaponWaiver,
            targetFlanked: options.targetFlanked === true,
            flanking: atk.flanking,
            targetAnimal: options.targetAnimal === true,
            gameHunter: atk.gameHunter,
            fogSmoke: atk.fogSmoke,
            ambientLight: atk.ambientLight,
            targetVulnerable: options.targetVulnerable === true,
            millionDollarSkillDeclared: millionDollar,
            targetFlatFooted: options.targetFlatFooted === true,
            sniper: atk.sniper,
            fireMode: atk.fireMode ?? null,
            recoil: atk.recoil ?? 0,
            recoilStrength: atk.recoilStrength ?? null,
            recoilPenalty: atk.recoilPenalty,
            rangeKnown: atk.rangeKnown,
            distanceFeet: atk.distanceFeet ?? null,
            rangeIncrement: atk.range,
            rangePenalty: atk.rangePenalty,
            rangePenaltyPerIncrement: atk.rangePenaltyPerIncrement,
            rangePenaltyBase: atk.rangePenaltyBase ?? atk.rangePenalty,
            improvedVisionReduction: atk.improvedVisionReduction ?? 0,
            sensoryTarget: atk.sensoryTarget ?? null,
            maximumRange: atk.maximumRange ?? null,
            hands: atk.hands,
            trained: atk.trained,
            ranged: atk.ranged,
            weaponOperation: atk.operation,
            vehicleMounted: typeof options.vehicleMounted === "boolean" ? options.vehicleMounted : undefined,
            aimed: !!atk.stance.aimed,
            braced: !!atk.stance.braced,
            attackAction: atk.stance.attackAction,
            aimBonus: atk.stance.aimBonus,
            braceBonus: atk.stance.braceBonus,
            braceAction: atk.stance.braceAction,
            ammunitionId: w.loadedAmmoId || null
          },
          improvised: !!item.system.improvised
        }
      );
      // A villain role is the GC's knowledge: the note goes to the GC alone (pp.447–448).
      // A player's own client would see the whisper it writes: the GC's client posts it for a player's attack.
      if (message && targetRole && game.user?.isGM) await whisperTargetRole(targetRole, atk.threat);
      if (message && shotsFired) await spendWeaponShots(item, shotsFired);
      return message;
    }

    async useOneInAMillion(options = {}) {
      let input = options;
      if (!input.kind) {
        const esc = foundry.utils.escapeHTML;
        input = await systemDialog.input({
          window: { title: loc`One in a Million: declare before rolling` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options"><p>${loc`Once per session, Soldier 14 may declare a natural 20 before an attack, Fortitude save or STR/CON skill check. For skills, choose this ability in the skill dialog instead.`}</p><label>${loc`Check`} <select name="kind"><option value="attack">${loc`Weapon attack`}</option><option value="fort">${loc`Fortitude save`}</option></select></label><label>${loc`Weapon for attack`} <select name="weaponId">${this.items
            .filter(i => i.type === "weapon" && !isResourceLock(i))
            .map(i => `<option value="${i.id}">${esc(i.name)}</option>`)
            .join("")}</select></label></div>`
        });
        if (!input) return null;
      }
      if (input.kind === "fort") return this.rollSave("fort", { oneInAMillion: true });
      const weapon = this.items.get(input.weaponId);
      if (input.kind !== "attack" || !weapon || weapon.type !== "weapon")
        throw new Error(loc`Choose an owned weapon or Fortitude save.`);
      return this.rollAttack(weapon, { oneInAMillion: true });
    }

    async rollRangedAttack(item, options = {}) {
      if (!this.isOwner) return null;
      if (actorUnableToAct(this))
        return refuse(loc`${this.name} cannot attack while unable to act. Recover from the condition first.`);
      const unavailable = weaponErrorState(item?.system);
      if (unavailable) return refuse(loc`${item.name}: ${unavailable.reason}`);
      let input = options;
      if (!Object.keys(input).length) {
        const preview = this.weaponAttack(item),
          esc = foundry.utils.escapeHTML;
        input = await systemDialog.input({
          window: { title: loc`Ranged attack: ${item.name}` },
          rejectClose: false,
          render: (event, dialog) => {
            measureInto(this)(event, dialog);
            linkFireActionChoice(dialog?.element ?? event?.target);
          },
          content: rollPipeline.dialog({ dialog: "rangedAttack", actor: this, esc, item, options, preview })
        });
        if (!input) return null;
      }
      if (actorUnableToAct(this))
        return refuse(loc`${this.name} cannot attack while unable to act. Recover from the condition first.`);
      input = await reviewAttackTurn(this, input);
      if (!input) return null;
      const currentError = weaponErrorState(item?.system);
      if (currentError) return refuse(loc`${item.name}: ${currentError.reason}`);
      input = rollPipeline.read({ dialog: "rangedAttack", actor: this, item }, input);
      const ammunition = weaponAmmunition(item);
      if (ammunition) input = { ...input, shotsRemaining: ammunition.loaded };
      else if (weaponHasUnlimitedAmmunition(item)) input = { ...input, shotsRemaining: null };
      // Cover Fire and Suppressive Fire take the action without an attack check.
      if (input.fireAction === "coverFire") return coverFire(this, item, input);
      if (input.fireAction === "suppressiveFire") return suppressiveFire(this, item, input);
      if (input.distanceFeet === null) return refuse(loc`Enter the target distance before making a measured attack.`);
      return this.rollAttack(item, input);
    }

    async resolveUnnerving(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid || (message.blind && !game.user.isGM))
        throw new Error(loc`Use an owned visible damage record.`);
      if (!unnervingEligible(this.system, message.flags.spycraft2))
        return refuse(loc`Unnerving is not available for this damage record.`);
      let input = options;
      if (!input.target) {
        input = await systemDialog.input({
          window: { title: loc`Unnerving: additional stress` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options"><label>${loc`Target`} <input name="target" required /></label><label><input data-sc2-required type="checkbox" name="damageInflictedConfirmed" /> ${loc`This unarmed/melee attack actually inflicted at least one point of damage after defenses`}</label><p>${loc`Rolls 1d4 stress per selected grade, maximum 3d4. Apply the target’s stress defenses separately. Record each attack’s added stress once.`}</p></div>`
        });
        if (!input) return null;
      }
      unnervingPlan(this.system, message.flags.spycraft2, input);
      return queueResources(
        [this],
        async () => {
          if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid)
            throw new Error(loc`Ownership or the acting character changed.`);
          const check = message.flags.spycraft2,
            plan = unnervingPlan(this.system, check, input),
            before = structuredClone(check.unnerving);
          await message.update({ "flags.spycraft2.unnerving": { ...plan, recorded: true } });
          try {
            return await this.rollCheck(plan.formula, this.getRollData(), {
              flavor: loc`Unnerving: ${foundry.utils.escapeHTML(plan.target)} — ${plan.formula} additional stress damage (p.451). Apply stress defenses separately.`,
              checkKind: "damage",
              unnervingStress: { ...plan, parentMessageUuid: message.uuid ?? message.id },
              unarmed: check.unarmed === true,
              weaponUuid: check.weaponUuid ?? "",
              weaponProficiency: check.weaponProficiency ?? "",
              threat: 0,
              error: 0
            });
          } catch (error) {
            await message.update(
              before === undefined
                ? { ...Object.fromEntries([deletionEntry("flags.spycraft2.unnerving")]) }
                : { "flags.spycraft2.unnerving": before }
            );
            throw error;
          }
        },
        { messages: [message] }
      );
    }

    async rollDamage(item, options = {}) {
      if (options.underwater === undefined && options.sourceAttack?.uuid) {
        const source = fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2;
        if (source?.attackContext?.underwater === true) options = { ...options, underwater: true };
      }
      const sourceCheck = options.sourceAttack?.uuid ? fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2 : null;
      const targetChoices = damageTargetChoices({
          declared:
            options.sourceAttack?.targetUuid ||
            sourceCheck?.attackResolution?.targetUuid ||
            sourceCheck?.attackContext?.targetActorUuid ||
            ""
        }),
        sideHits = eligibleSideStanceHits(this, item),
        attackBonusHits = eligibleAttackDamageHits(this, item),
        automaticAttackBonus =
          attackBonusHits.length === 1 &&
          (!sideHits.length ||
            (sideHits.length === 1 && sideHits[0].proof.attackUuid === attackBonusHits[0].proof.attackUuid))
            ? attackBonusHits[0]
            : null;
      // Shift-click: roll with what applies by itself (a single recorded attack bonus), and no optional extras.
      if (options.quick === true && options.includeSneakAttack === undefined)
        options = {
          ...options,
          includeSneakAttack: false,
          ...(automaticAttackBonus && !options.attackDamageSourceUuid
            ? { attackDamageSourceUuid: automaticAttackBonus.message.uuid }
            : {})
        };
      if (
        item.system.weaponCategory === "mortar" &&
        /\d*d\d+/i.test(item.system.damage) &&
        !Object.hasOwn(options, "mortarSpaceConfirmed")
      ) {
        const input = await askFollowUp(systemDialog, "mortarDamage", { actor: this, item, options });
        if (!input) return null;
        options = { ...options, ...input };
      }
      if (
        item.system.weaponCategory === "grenadeLauncher" &&
        item.system.mountRequirement &&
        /\d*d\d+/i.test(item.system.damage) &&
        !["underbarrelMountConfirmed", "usingIntegralTripod", "vehicleMounted"].some(key => Object.hasOwn(options, key))
      ) {
        const input = await askFollowUp(systemDialog, "launcherDamage", { actor: this, item, options });
        if (!input) return null;
        options = { ...options, ...input };
      }
      if (
        options.includeSneakAttack === undefined &&
        (hasSneakAttackSource(this.system, item.system) ||
          sideHits.length ||
          attackBonusHits.length ||
          characterReminders(this, { kind: "damage" }).length ||
          (inClosedStance(this.system) && unarmedWeapon(item.system)) ||
          this.system.activeFeatNames?.some(n => ["Horde Supremacy", "Tac-Squad Supremacy"].includes(n)) ||
          styleOverCaliberEligible(this.system, item.system))
      ) {
        const trickSneakHit = automaticAttackBonus?.proof.sneakDice ? automaticAttackBonus : null;
        const input = await systemDialog.input({
          window: { title: attackBonusHits.length ? loc`Damage and attack benefits` : loc`Damage and sneak attack` },
          rejectClose: false,
          content: rollPipeline.dialog({
            dialog: "damage",
            actor: this,
            item,
            attackBonusHits,
            automaticAttackBonus,
            sideHits,
            targetChoices,
            trickSneakHit,
            // What the attack card already recorded, so the damage dialog does not ask for it again.
            attackFacts: options.sourceAttack?.uuid
              ? (fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2?.attackContext ?? null)
              : null
          })
        });
        if (!input) return null;
        options = {
          ...options,
          ...rollPipeline.read({ dialog: "damage", actor: this, item }, input),
          includeSneakAttack: !!input.includeSneakAttack
        };
      }
      // The attack card already recorded how far away the target was; the damage roll reuses that distance.
      if (options.distanceFeet === undefined || options.distanceFeet === null || options.distanceFeet === "") {
        const recorded = recordedAttackDistance(
          options.sourceAttack?.uuid ? fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2 : null
        );
        if (recorded !== null) options = { ...options, distanceFeet: recorded };
      }
      if (/\blaser\b/i.test(item.system.damage ?? "")) {
        const source = options.sourceAttack?.uuid
          ? fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2?.attackContext
          : null;
        if (options.laserRangeIncrement === undefined && Number.isFinite(source?.rangeIncrement))
          options = { ...options, laserRangeIncrement: source.rangeIncrement };
        if (options.distanceFeet === undefined || options.distanceFeet === null || options.distanceFeet === "") {
          const input = await systemDialog.input({
            window: { title: loc`Laser damage — distance` },
            rejectClose: false,
            content: `<label>${loc`Target distance (ft.)`} <input name="distanceFeet" type="number" min="0" step="any" required /></label>`
          });
          if (!input) return null;
          const distanceFeet = Number(input.distanceFeet);
          if (input.distanceFeet === "" || !Number.isFinite(distanceFeet) || distanceFeet < 0)
            return refuse(loc`Enter a nonnegative target distance before rolling laser damage.`);
          options = { ...options, distanceFeet };
        }
      }
      const cqbPreview = cqbRangePlan(this.system, item.system, options, "damage");
      if (cqbPreview.active && cqbPreview.basics && !cqbPreview.known) {
        // Standalone damage starts with the current controlled token's distance. Without a map, a same-fight
        // attack with this weapon offers its recorded distance for the player to keep or change.
        // Only an attack on the character targeted now counts: a range kept from another target would be wrong here.
        // With several targets, or none, nothing is assumed.
        const marked = [...(game.user?.targets ?? [])];
        const aimed = marked.length === 1 ? (marked[0]?.actor?.uuid ?? "") : "";
        const measurement = aimed ? meleeReach(this, 5, aimed) : null;
        const newest = !aimed
          ? null
          : [...(game.messages ?? [])].reverse().find(m => {
              const c = m.flags?.spycraft2;
              return (
                c?.checkKind === "attack" &&
                c.actorUuid === this.uuid &&
                c.weaponUuid === item.uuid &&
                (c.rollCombat?.id ?? c.combatId ?? null) ===
                  (this.participatingCombat?.started ? this.participatingCombat.id : null) &&
                (c.attackResolution?.targetUuid || c.attackContext?.targetActorUuid) === aimed
              );
            });
        const input = await askFollowUp(systemDialog, "cqbDamageDistance", {
          actor: this,
          item,
          options: {
            ...options,
            knownDistanceFeet:
              measurement?.distanceFeet ?? (newest ? recordedAttackDistance(newest.flags.spycraft2) : null),
            knownDistanceFromMap: !!measurement
          }
        });
        if (!input) return null;
        const n = input.distanceFeet;
        if (!Number.isFinite(n) || n < 0)
          return refuse(
            loc`No damage rolled: enter the target's distance in feet for CQB Basics, then roll damage again.`
          );
        options = { ...options, distanceFeet: n };
      }
      if (
        specialistApplies(this.system, item.system, "Killer Instinct") &&
        !item.system.isMelee &&
        !["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"].includes(item.system.proficiency) &&
        options.withinCQB === undefined
      ) {
        const input = await askFollowUp(systemDialog, "killerInstinct", { actor: this, item, options });
        if (!input) return null;
        options = { ...options, ...input };
      }
      const attackDamageBenefit = options.attackDamageSourceUuid
        ? makeAttackDamageProof(this, item, options.attackDamageSourceUuid, {
            targetUuid: options.targetActorUuid || options.targetActor?.uuid,
            impaleDefense: options.impaleDefense
          })
        : null;
      options = {
        ...options,
        attackDamageBonus: attackDamageBenefit?.bonus ?? 0,
        ...(attackDamageBenefit?.hands ? { hands: attackDamageBenefit.hands } : {})
      };
      const damageWeaponSource = current => ({
        ...styleOverCaliberWeapon(this.system, current.system, options),
        favoredGearUnavailableReason: current.system.favoredGearUnavailableReason,
        ...(options.kick === true ? { kick: true } : {}),
        ...(options.closedStanceTarget === true ? { closedStanceTarget: true } : {}),
        ...(options.unarmedTrick ? { unarmedTrick: options.unarmedTrick } : {}),
        ...(options.hordeSupremacy === true ? { hordeSupremacy: true } : {}),
        ...(options.doubleJab === true ? { doubleJab: true } : {}),
        ...(options.brush === true && unarmedWeapon(current.system) ? { damage: "1d6", brush: true } : {}),
        id: current.id ?? current._id,
        name: current.name,
        // Power Kick adds armor-piercing (2) and takedown to the Kick's damage.
        qualities: grantedMeleeQuality(
          options.unarmedTrick === "clothesline"
            ? grantedMeleeQuality(current.system.qualities ?? "", "TKD")
            : options.kick === true
              ? kickDamageWeapon({ qualities: current.system.qualities ?? "" }, options.kickTrick).qualities
              : (current.system.qualities ?? ""),
          attackDamageBenefit?.grantedQuality
        )
      });
      const damageWeaponContext = current => {
        const context = this.weaponContext(current, options),
          p = attackDamageBenefit?.projectile;
        if (p)
          context.ammunition = {
            name: p.label ?? "Recorded " + p.kind,
            ammunitionKind: p.kind,
            ammunitionOnly: p.ammunitionOnly,
            damage: p.damage,
            errorThreat: p.errorThreat,
            explosiveAmmunition: p.explosive,
            quantity: 1
          };
        return context;
      };
      const damage = weaponDamage(this.system, damageWeaponSource(item), damageWeaponContext(item), this.type);
      if (damage?.blocked) return refuse(damage.blockedReason);
      const finesseDamage = {
        meleeArmorPiercing: damage?.meleeArmorPiercing?.evidence,
        formula: damage?.formula,
        damageText: damage?.damageText,
        basic: damage?.finesseBasic,
        used: damage?.finesse,
        bonus: damage?.bonus,
        grip: damage?.grip
      };
      const validateFinesseDamage = async () => {
        await options.validateAttackContext?.();
        const current = item.id && this.items?.get ? this.items.get(item.id) : item;
        if (!current) throw new Error(loc`The finesse damage weapon was removed.`);
        const next = weaponDamage(this.system, damageWeaponSource(current), damageWeaponContext(current), this.type);
        if (
          JSON.stringify({
            meleeArmorPiercing: next?.meleeArmorPiercing?.evidence,
            formula: next?.formula,
            damageText: next?.damageText,
            basic: next?.finesseBasic,
            used: next?.finesse,
            bonus: next?.bonus,
            grip: next?.grip
          }) !== JSON.stringify(finesseDamage)
        )
          throw new Error(loc`The finesse damage source or modifier changed during the roll.`);
      };
      const cqbDamageSnapshot = damage?.cqbRange?.active ? JSON.stringify(damage.cqbRange) : null,
        validateCQBRange = cqbDamageSnapshot
          ? () => {
              const current = item.id && this.items?.get ? this.items.get(item.id) : item;
              if (!current) throw new Error(loc`The CQB damage weapon was removed.`);
              const next = weaponDamage(
                this.system,
                damageWeaponSource(current),
                damageWeaponContext(current),
                this.type
              );
              if (JSON.stringify(next?.cqbRange) !== cqbDamageSnapshot)
                throw new Error(loc`CQB source, weapon or range changed during this damage roll.`);
            }
          : null;
      const sideStanceDamage =
        options.includeSneakAttack === true && options.sideStanceSourceUuid
          ? makeSideStanceDamageProof(this, item, options.sideStanceSourceUuid, {
              targetUuid: options.targetActorUuid || options.targetActor?.uuid
            })
          : null;
      if (sideStanceDamage) {
        if (attackDamageBenefit && attackDamageBenefit.attackUuid !== sideStanceDamage.attackUuid)
          throw Error(loc`Choose the same recorded attack for its damage bonus and Side Stance die.`);
        options = { ...options, targetActorUuid: sideStanceDamage.targetUuid };
      }
      if (attackDamageBenefit)
        options = {
          ...options,
          targetActorUuid: attackDamageBenefit.manualTargetName ? "" : attackDamageBenefit.targetUuid
        };
      const targetUuid = Object.hasOwn(options, "targetActorUuid")
          ? options.targetActorUuid
          : (options.targetActor?.uuid ?? targetChoices.selected),
        targetActor = await resolveDamageTarget(targetUuid);
      // Snake Strike: the drawn weapon's next hit this round on the Feinted opponent adds 1 sneak attack die.
      const snakeStrike =
        options.snakeStrike === true && options.includeSneakAttack === true
          ? snakeStrikeOpen(this.system, {
              combatId: this.participatingCombat?.id,
              round: this.participatingCombat?.round,
              weaponId: item.id,
              targetUuid: targetActor?.uuid ?? "",
              posted: [...(game.messages ?? [])].map(m => m.flags?.spycraft2).filter(Boolean)
            })
          : null;
      if (options.snakeStrike === true && options.includeSneakAttack === true && !snakeStrike)
        throw new Error(
          loc`No open Snake Strike for this weapon and target this round. Record it from the Main tab after the Feint.`
        );
      const sneak = sneakAttackDamagePlan(
          this.system,
          { ...item.system, range: this.weaponAttack(item, options).range },
          {
            ...options,
            sideStanceDie: !!sideStanceDamage,
            trickSneak:
              options.includeSneakAttack === true && attackDamageBenefit?.sneakDice
                ? { source: attackDamageBenefit.sneakSource, dice: attackDamageBenefit.sneakDice }
                : snakeStrike
                  ? { source: "Snake Strike", dice: 1 }
                  : null,
            whirlingFlankingProof: whirlingAttackProof(this, {
              targetFlanked: options.targetFlanked,
              targetActorUuid: targetActor?.uuid
            }),
            targetSystem: targetActor?.system ?? null
          }
        ),
        sneakAttackTarget = sneak.active ? sneakAttackTargetSnapshot(targetActor) : null;
      // Dirty Fighting Basics: sneak attack damage its owner suffers is halved, rounded up (p.185).
      const sneakHalved = sneak.active && halvesSneakDamage(targetActor?.system);
      if (!damage?.formula) return refuse(game.i18n.format("SPYCRAFT.Weapon.NoDamage", { name: item.name }));
      // Pummel: double the standard subdual damage of an unarmed hit (p.358).
      const pummel =
        options.pummel === true &&
        (item.system.proficiency === "unarmed" || /\bNKL\b/.test(item.system.qualities ?? ""));
      if (options.pummel === true && !pummel) return refuse(loc`Pummel is an unarmed attack.`);
      // Only the weapon's damage is doubled: bonus dice such as sneak attack are added after a multiplier (p.329).
      let formula = pummel ? `(${damage.formula}) * 2` : damage.formula;
      if (sneak.active) formula = `${formula} + ${sneakHalved ? `ceil((${sneak.formula}) / 2)` : sneak.formula}`;
      // Opportunist: a hit from its final attack deals half standard damage, rounded up (p.175).
      const opportunistDamage = options.opportunistAttackUuid
        ? opportunistDamageSource(fromUuidSync(options.opportunistAttackUuid), {
            actorUuid: this.uuid,
            weaponUuid: item.uuid,
            messages: game.messages ?? [],
            rerollOf: options.rerollOf
          })
        : null;
      if (opportunistDamage) formula = halvedFormula(formula);
      return this.rollCheck(formula, this.getRollData(), {
        breakdown: damage?.bonusRows,
        underwaterDamage: damage.underwaterDamage,
        featReminders: options.featReminders,
        sourceAttack: options.sourceAttack ?? null,
        weaponDamageText: damage.damageText ?? item.system.damage,
        pummelDamage: pummel,
        styleOverCaliber: options.styleOverCaliber === true,
        kick: options.kick === true,
        hordeSupremacy: options.hordeSupremacy === true,
        ...(snakeStrike && sneak.active ? { snakeStrike: snakeStrike.id } : {}),
        kickTrick: options.kickTrick ?? null,
        doubleJab: options.doubleJab === true,
        brush: options.brush === true,
        closedStanceTarget: options.closedStanceTarget === true,
        opportunistDamage,
        meleeArmorPiercing: damage.meleeArmorPiercing.evidence,
        attackDamageBenefit,
        sideStanceDamage,
        finesseDamage,
        validateAttackContext: validateFinesseDamage,
        weaponQualities: damage.effectiveQualities,
        flavor: `${damage.laserDamage ? loc`Laser: range increment ${damage.laserDamage.increment}, ${damage.laserDamage.removed} base damage dice removed (p.338).` + " " : ""}${damage.underwaterDamage ? loc`Underwater melee: half standard damage, rounded up (p.349).` + " " : ""}${game.i18n.localize("SPYCRAFT.Damage")}: ${foundry.utils.escapeHTML(item.name)} (${foundry.utils.escapeHTML(damage.damageText ?? item.system.damage)})${damage.ammunition ? ` — ${foundry.utils.escapeHTML(damage.ammunition)}` : ""}${damage.meleeArmorPiercing.evidence ? `<br><small>${foundry.utils.escapeHTML(damage.meleeArmorPiercing.notes.join(" "))}</small>` : ""}${attackDamageBenefit ? `<br><small>${loc`${foundry.utils.escapeHTML(attackDamageBenefit.source)}: recorded attack damage +${attackDamageBenefit.bonus}, once against ${foundry.utils.escapeHTML(attackDamageBenefit.manualTargetName ?? loc`the recorded target`)}.${attackDamageBenefit.sneakDice ? loc` ${attackDamageBenefit.sneakSource}: its hit supplies ${attackDamageBenefit.sneakDice} die of sneak attack damage when the sneak attack conditions are met.` : ""}${attackDamageBenefit.grantedQuality === "TKD" ? loc` Takedown: if a character suffers damage, resolve Fortitude at pre-DR damage (+10 DC if wounds were lost); failure causes sprawled.` : ""}`}</small>` : ""}${sneak.active ? `<br><small>${foundry.utils.escapeHTML(sneak.notes)}</small>` : ""}${damage.cqbRange?.active ? `<br><small>${foundry.utils.escapeHTML(damage.cqbRange.notes.join(" "))}</small>` : ""}${damage.markDamage?.active ? `<br><small>${foundry.utils.escapeHTML(damage.markDamage.note)}</small>` : ""}${pummel ? loc` — Pummel: double subdual damage, never lethal` : ""}${options.styleOverCaliber === true ? loc` — Style Over Caliber: 1d10+2 standard damage` : ""}${options.kick === true ? loc` — Kick: Strength modifier added twice` : ""}${options.kickTrick === "powerKick" ? loc` — Power Kick: armor-piercing (2), takedown` : ""}${options.doubleJab === true ? loc` — Double Jab: 2 fewer damage per die (minimum 1)` : ""}${options.brush === true ? loc` — Brush: 1d6 subdual; the target’s Initiative Count drops by this amount` : ""}${sneakHalved ? loc` — Dirty Fighting Basics: the target takes half the sneak attack damage, rounded up` : ""}${options.hordeSupremacy === true ? loc` — Horde Supremacy: +2 morale damage` : ""}${options.closedStanceTarget === true ? loc` — Closed Stance: +2 against the opponent in my square` : ""}${options.kickTrick === "guillotine" ? loc` — Guillotine Kick: the target makes a Fortitude save (DC 10 + this damage) or is sent reeling` : ""}${opportunistDamage ? loc` — Opportunist: half damage, rounded up` : ""}`,
        validateCQBRange,
        cqbRange: damage.cqbRange?.active ? damage.cqbRange : null,
        mortarOperation: damage.mortarOperation?.applicable ? damage.mortarOperation : null,
        launcherOperation: damage.launcherOperation?.applicable ? damage.launcherOperation : null,
        unnervingAvailableGrade: unnervingGrade(this.system),
        weaponUuid: item.uuid,
        weaponProficiency: damage.launcherOperation?.proficiency ?? item.system.proficiency,
        sneakAttackTarget,
        sneakAttack: sneak.active ? sneak : null,
        conditionDamagePenalty: damage.conditionDamagePenalty,
        conditionDamageIncluded: true,
        checkKind: "damage",
        threat: 0,
        error: 0,
        unarmed: item.system.proficiency === "unarmed" || /\bNKL\b/.test(item.system.qualities ?? ""),
        improvised: !!item.system.improvised
      });
    }

    /** Spend and roll the selected action die, retaining the granted die type. */
  };
