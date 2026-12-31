/**
 * Dialogs the attack-rolls actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { trackedBrace } from "../../rolls/tracked-brace.mjs";
import { optionsMarkup, raw } from "../dialog-kit.mjs";
import { rollDialogKey, systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { esc } from "../../html.mjs";
import { characterName, numberedName } from "../../rules/token-numbers.mjs";
import { rollPipeline } from "../../rolls/index.mjs";
import { loadRollDialogTemplate } from "../../rolls/dialog-templates.mjs";
import {
  addQuickRollCue,
  restoreChoices,
  choiceKey,
  dialogTargetChanged,
  NEW_TARGET_SAFE_CHOICES,
  quickAttackHasTarget,
  verifyVehicleMounted
} from "../remembered-choices.mjs";
import { buildDialogPills } from "../modifier-pills.mjs";
import { mountDialogModifierPills } from "./pill-strip-bridge.mjs";
import { measureAttack, measureInto } from "../map.mjs";
import { cqbRangedWeapon, recordedAttackDistance } from "../../rules/cqb.mjs";
import { reachIncreaseFeet } from "../../rules/reach.mjs";
import {
  enhanceAttackDialog,
  linkCalledShotArmor,
  installAttackPreview,
  holdUntilValid,
  keepOnScreen,
  linkFireActionChoice
} from "../attack-dialog-ux.mjs";
import { aimMarked, attackActionCost } from "../../rules/combat-actions.mjs";
import { calledShotPlan } from "../../rules/called-shot.mjs";
import { flankingAttackEffects } from "../../rules/class-checks.mjs";
import { weaponAmmunition, weaponHasUnlimitedAmmunition } from "../ammunition-use.mjs";
import { askFollowUp } from "../../rolls/dialogs/follow-ups.mjs";
import { isResourceLock } from "../../services/transactions.mjs";
import {
  calledShotArmorForTarget,
  measuredShotInput,
  beyondReachAtOpen,
  reachProblem,
  halfActionFireUse
} from "../../documents/actor/attack-rolls.mjs";

export function restoreAttackChoices(root, actor, item, options, openTargetUuid, allowKeys) {
  restoreChoices(choiceKey("attack", actor, item.id), root, { allowKeys });
  const brace = trackedBrace(actor, item, openTargetUuid);
  if (!brace) return;
  const braceBox = root?.querySelector?.('input[name="braced"]');
  const surfaceBox = root?.querySelector?.('input[name="stableSurface"]');
  if (braceBox) braceBox.checked = options?.braced ?? true;
  if (surfaceBox) surfaceBox.checked = options?.stableSurface ?? brace.surface;
}

registerActorPrompts({
  "attack-rolls.reviewAttackTurn": actor =>
    systemDialog.confirm({
      window: { title: loc`Attack outside your turn?` },
      content: `<p>${loc`This is not ${esc(characterName(actor))}'s turn or a triggered readied action. Continue only with GC permission.`}</p><p>${loc`This attack rolls and spends ammunition. Its card will show that it was outside your turn.`}</p>`,
      yes: { label: loc`GC allowed this attack` },
      no: { label: loc`Cancel` },
      defaultYes: false,
      rejectClose: false
    }),
  "attack-rolls.rollAttack": async (actor, { item, needsCQB, options, reachChecked, beyond }) => {
    await Promise.all([
      loadRollDialogTemplate("attack"),
      ...(Number(item?.system?.range) > 0 ? [loadRollDialogTemplate("rangedAttack")] : [])
    ]);
    return systemDialog.input({
      single: rollDialogKey("attack", actor, item.id, options),
      // The dialog names the attack it rolls, in its title and on its main button.
      window: { title: loc`${numberedName(characterName(actor), actor)}: ${item.name} attack` },
      position: { width: 560 },
      rejectClose: false,
      ok: { label: loc`Roll ${item.name} attack` },
      render: (event, dialog) => {
        const mapTargets = [...(globalThis.game?.user?.targets ?? [])];
        const openTargetUuid =
          options?.targetActorUuid || (quickAttackHasTarget(actor, mapTargets) ? mapTargets[0].actor.uuid : "");
        const allowKeys = dialogTargetChanged(actor, item, openTargetUuid, {
          fromQuickFallback: options?.quickNoTarget === true
        })
          ? NEW_TARGET_SAFE_CHOICES
          : null;
        restoreAttackChoices(dialog?.element ?? event?.target, actor, item, options, openTargetUuid, allowKeys);
        addQuickRollCue(dialog?.element ?? event?.target);
        measureInto(actor, {
          melee: !cqbRangedWeapon(item.system),
          reachFeet: 5 + (reachIncreaseFeet(item.system.qualities ?? "") || 0)
        })(event, dialog);
        enhanceAttackDialog(event, dialog);
        // An entry the roll would refuse (a missing distance, say) keeps the dialog open with the reason in it,
        // so the choices made are not lost.
        const root = dialog?.element ?? event?.target;
        const braceBox = root?.querySelector?.('input[name="braced"]');
        const surfaceBox = root?.querySelector?.('input[name="stableSurface"]');
        let autoBrace = options?.braced == null && !!trackedBrace(actor, item);
        let autoSurface = options?.stableSurface == null;
        braceBox?.addEventListener("change", () => {
          autoBrace = false;
        });
        surfaceBox?.addEventListener("change", () => {
          autoSurface = false;
        });
        const buildAttackPills = () => {
          const selectedTargetUuid =
            root?.querySelector?.('[name="targetActorUuid"]')?.value || options?.targetActorUuid || "";
          const selectedTargetToken = selectedTargetUuid
            ? ((globalThis.canvas?.tokens?.placeables ?? []).find(t => t.actor?.uuid === selectedTargetUuid) ??
              globalThis.fromUuidSync?.(selectedTargetUuid)?.getActiveTokens?.()?.[0] ??
              null)
            : null;
          let measuredNow;
          try {
            measuredNow =
              selectedTargetUuid && !selectedTargetToken
                ? null
                : measureAttack(
                    actor,
                    {
                      melee: !cqbRangedWeapon(item.system),
                      reachFeet: 5 + (reachIncreaseFeet(item.system.qualities ?? "") || 0)
                    },
                    selectedTargetToken
                  );
          } catch {
            measuredNow = null;
          }
          return buildDialogPills({
            kind: "attack",
            actor,
            measured: measuredNow,
            environment: measuredNow?.environment ?? null,
            aimActive: aimMarked(actor.getFlag?.("spycraft2", "aim"), globalThis.game?.combat, selectedTargetUuid),
            braceActive: !!trackedBrace(actor, item, selectedTargetUuid),
            vehicleMountedVerified: verifyVehicleMounted(actor, item).verified
          });
        };
        const pillBridge = mountDialogModifierPills(root, { dialog, actor, buildPills: buildAttackPills });
        linkCalledShotArmor(root, calledShotArmorForTarget);
        installAttackPreview(root, {
          weaponName: item.name,
          targetFirst: actor.type === "npc",
          preview: values => {
            const read = rollPipeline.read({ dialog: "attack", actor: actor, item, needsCQB, entered: values }, {});
            const measured = measuredShotInput(actor, item, needsCQB, values);
            const plan = actor.weaponAttack(item, { ...options, ...read, ...measured });
            return {
              ...plan,
              distanceFeet: measured.distanceFeet ?? read.distanceFeet,
              total:
                plan.total +
                (Math.trunc(Number(read.situationalModifier)) || 0) -
                (options.finalAttack?.source === "trip" ? 4 : 0)
            };
          }
        });
        // Aim ticked from an Aim taken at one target is unticked when another target is chosen in the dialog,
        // so its bonus never reaches a target it was not taken at (p.352).
        const aimBox = root?.querySelector?.('input[name="aimed"]'),
          aimFlag = actor.getFlag?.("spycraft2", "aim"),
          aimFromFlag = !!aimBox && !!aimFlag && aimMarked(aimFlag, game.combat, "");
        const stillAimed = uuid => aimMarked(aimFlag, game.combat, uuid ?? "");
        let aimOptedOut = false;
        aimBox?.addEventListener("change", () => {
          aimOptedOut = !aimBox.checked;
        });
        root?.querySelector?.('[name="targetActorUuid"]')?.addEventListener("change", changed => {
          if (autoBrace && braceBox) {
            const brace = trackedBrace(actor, item, changed.target.value);
            braceBox.checked = !!brace;
            if (autoSurface && surfaceBox) surfaceBox.checked = !!brace?.surface;
          }
          pillBridge?.refresh?.();
          // Back on the target it was taken at, Aim is ticked again, unless the player unticked it themselves.
          if (aimFromFlag && aimBox) aimBox.checked = aimOptedOut ? false : stillAimed(changed.target.value);
          // The Reach line follows the target chosen, at once rather than at the next Roll.
          const confirm = root.querySelector("[data-beyond-reach]");
          if (!confirm) return;
          const dueling = !!root.querySelector('input[name="duelingReach"]')?.checked;
          const now =
            changed.target.value || dueling
              ? beyondReachAtOpen(
                  actor,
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
          if (pillBridge?.strip?.blocksOneClick?.()) return loc`Confirm unknown cover or environment before rolling.`;
          // Number fields are read as numbers, as the dialog itself hands them back.
          const values = { ...raw };
          for (const control of root?.querySelectorAll?.('input[type="number"][name]') ?? [])
            if (typeof values[control.name] === "string")
              values[control.name] = values[control.name].trim() === "" ? null : Number(values[control.name]);
          // Out of reach and not confirmed: the dialog says so rather than closing on nothing. The target chosen
          // in the dialog is the one measured, so picking another one there is checked too.
          const declared = {
            ...options,
            duelingReach: options.duelingReach === true || values.duelingReach === true || values.duelingReach === "on"
          };
          const chosenBeyond =
            values.targetActorUuid || declared.duelingReach
              ? beyondReachAtOpen(actor, item, declared, values.targetActorUuid ?? "")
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
            const far = reachProblem(actor, item, declared, values.targetActorUuid ?? "");
            if (far) return loc`${far} Move closer first, or ask the GC.`;
          }
          const on = value => value === true || value === "on";
          if (autoBrace && on(values.braced) && !trackedBrace(actor, item, values.targetActorUuid || openTargetUuid))
            return loc`Brace no longer applies. Clear Brace or choose another target.`;
          // A box ticked by hand is held to the same target while an Aim taken at someone else still stands.
          const aimStands = aimFromFlag || (!!aimFlag?.targetUuid && stillAimed(""));
          if (aimStands && on(values.aimed) && values.targetActorUuid && !stillAimed(values.targetActorUuid))
            return aimFlag?.targetUuid && globalThis.fromUuidSync?.(aimFlag.targetUuid)?.name
              ? loc`Aim was taken at ${globalThis.fromUuidSync(aimFlag.targetUuid).name}: untick Aim, or choose that target.`
              : loc`Aim was taken at another target: untick Aim, or choose the target it was taken at.`;
          // A Called Shot the roll would refuse (no Aim, not adjacent) is said here, with the choices kept.
          const called = calledShotPlan(actor.system, {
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
            const measured = measuredShotInput(actor, item, needsCQB, values);
            // A flank the roll would refuse (a ranged flanker beyond CQB range) is said here, choices kept.
            if (on(values.targetFlanked)) {
              const flank = flankingAttackEffects(actor.system, item.system, {
                targetFlanked: true,
                distanceFeet: measured.distanceFeet ?? values.distanceFeet ?? options.distanceFeet ?? null
              });
              if (flank.blocked) return flank.reason;
            }
            const read = rollPipeline.read({ dialog: "attack", actor: actor, item, needsCQB, entered: values }, {});
            // A full-action fire (Autofire, Strafe, Cover Fire, Suppressive Fire) with less left of the player's
            // own turn is said here, choices kept, rather than after the dialog has closed.
            if (
              Number.isFinite(options.turnHalfActionsLeft) &&
              options.turnHalfActionsLeft < 2 &&
              attackActionCost({ fireAction: read?.fireAction }) === "full" &&
              !(options.turnHalfActionsLeft >= 1 && halfActionFireUse(actor, read?.fireAction))
            )
              return loc`This fire action takes a full action, and less is left this turn. Choose one attack, end your turn, or ask the GC.`;
            // A fire action the roll would refuse (no volley count, too few shots) is said here, choices kept.
            if (read?.fireAction && !["coverFire", "suppressiveFire"].includes(read.fireAction)) {
              const ammunition = weaponAmmunition(item);
              const preview = actor.weaponAttack(item, {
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
          actor: actor,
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
  },
  "attack-rolls.rollAttack2": actor =>
    systemDialog.wait({
      window: { title: loc`Cover Fire` },
      content: `<p>${loc`Autofire Basics lets you take Cover Fire as a half action once a round. Use it now?`}</p>`,
      buttons: [
        { action: "half", label: loc`Half action (uses Autofire Basics)`, default: true },
        { action: "full", label: loc`Full action` }
      ],
      rejectClose: false
    }),
  "attack-rolls.rollAttack3": (actor, { item, options }) =>
    askFollowUp(systemDialog, "reachGeometry", { actor: actor, item, options }),
  "attack-rolls.rollAttack4": actor =>
    systemDialog.input({
      window: { title: loc`Vitalize target` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`Vitalize is limited to one attempt per teammate per scene.`}</p><label><input name="confirmed" type="checkbox" data-sc2-required /> ${loc`The selected target is my teammate`}</label></div>`
    }),
  "attack-rolls.rollAttack5": (actor, { text }) =>
    systemDialog.confirm({
      window: { title: loc`Target beyond Reach` },
      rejectClose: false,
      // The attacker is named: a group attack asks once for each member.
      content: `<p>${esc(loc`${characterName(actor)}:`)} ${esc(text)}</p><p>${loc`Make this melee attack anyway?`}</p>`,
      yes: { label: loc`Attack anyway`, default: true },
      no: { label: loc`Cancel` }
    }),
  "attack-rolls.useOneInAMillion": (actor, { esc }) =>
    systemDialog.input({
      window: { title: loc`One in a Million: declare before rolling` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Once a session, Soldier 14 may declare a natural 20 before an attack, Fortitude save or STR/CON skill check. For skills, choose it in the skill dialog.`
          },
          raw(
            `<label>${loc`Check`} <select name="kind"><option value="attack">${loc`Weapon attack`}</option><option value="fort">${loc`Fortitude save`}</option></select></label>`
          ),
          {
            select: "weaponId",
            label: loc`Weapon for attack`,
            optionsHtml: raw(
              actor.items
                .filter(i => i.type === "weapon" && !isResourceLock(i))
                .map(i => `<option value="${i.id}">${esc(i.name)}</option>`)
                .join("")
            )
          }
        ]
      })
    }),
  "attack-rolls.rollRangedAttack": async (actor, { item, esc, options, preview }) => {
    await loadRollDialogTemplate("rangedAttack");
    return systemDialog.input({
      window: { title: loc`Ranged attack: ${item.name}` },
      rejectClose: false,
      render: (event, dialog) => {
        measureInto(actor)(event, dialog);
        linkFireActionChoice(dialog?.element ?? event?.target);
        installAttackPreview(dialog?.element ?? event?.target, {
          weaponName: item.name,
          targetFirst: actor.type === "npc",
          preview: values => {
            const read = rollPipeline.read({ dialog: "rangedAttack", actor: actor, item }, values);
            return { ...actor.weaponAttack(item, read), distanceFeet: read.distanceFeet };
          }
        });
      },
      content: rollPipeline.dialog({ dialog: "rangedAttack", actor: actor, esc, item, options, preview })
    });
  },
  "attack-rolls.resolveUnnerving": actor =>
    systemDialog.input({
      window: { title: loc`Unnerving: additional stress` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          { text: "target", label: loc`Target`, required: true },
          {
            check: "damageInflictedConfirmed",
            label: loc`This unarmed/melee attack actually inflicted at least one point of damage after defenses`,
            required: true
          },
          {
            note: loc`Rolls 1d4 stress per selected grade, maximum 3d4. Apply the target’s stress defenses separately. Record each attack’s added stress once.`
          }
        ]
      })
    }),
  "attack-rolls.rollDamage": (actor, { item, options }) =>
    askFollowUp(systemDialog, "mortarDamage", { actor: actor, item, options }),
  "attack-rolls.rollDamage2": (actor, { item, options }) =>
    askFollowUp(systemDialog, "launcherDamage", { actor: actor, item, options }),
  "attack-rolls.rollDamage3": async (
    actor,
    { attackBonusHits, item, automaticAttackBonus, sideHits, targetChoices, trickSneakHit, options }
  ) => {
    await loadRollDialogTemplate("damage");
    const attackFacts = options.sourceAttack?.uuid
      ? (fromUuidSync(options.sourceAttack.uuid)?.flags?.spycraft2?.attackContext ?? null)
      : null;
    return systemDialog.input({
      window: { title: attackBonusHits.length ? loc`Damage and attack benefits` : loc`Damage and sneak attack` },
      rejectClose: false,
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        const buildDamagePills = () => {
          const targetSelect = root?.querySelector?.('[name="targetActorUuid"]');
          const targetUuid = targetSelect ? targetSelect.value : (attackFacts?.targetActorUuid ?? "");
          const sameTarget = Boolean(attackFacts) && targetUuid === (attackFacts?.targetActorUuid ?? "");
          const targetActor = targetUuid ? globalThis.fromUuidSync?.(targetUuid) : null;
          const tStatuses = targetActor?.statuses ?? new Set();
          const tCond = targetActor?.system?.conditionContext ?? {};
          const targetHelpless =
            (sameTarget && attackFacts?.targetHelpless === true) ||
            tStatuses.has?.("helpless") ||
            tCond.helpless === true;
          const targetVulnerable =
            (sameTarget && attackFacts?.targetVulnerable === true) ||
            tStatuses.has?.("vulnerable") ||
            tStatuses.has?.("flatFooted") ||
            tStatuses.has?.("flat-footed") ||
            tCond.flatFooted === true ||
            tCond.vulnerable === true;
          return buildDialogPills({
            kind: "damage",
            actor,
            measured: {
              flanked: sameTarget && attackFacts?.targetFlanked === true,
              targetHelpless,
              targetVulnerable
            },
            braceActive: attackFacts ? Boolean(attackFacts.braced) : Boolean(actor.getFlag?.("spycraft2", "brace"))
          });
        };
        const pillBridge = mountDialogModifierPills(root, {
          dialog,
          actor,
          buildPills: buildDamagePills
        });
        root?.querySelector?.('[name="targetActorUuid"]')?.addEventListener("change", () => pillBridge?.refresh?.());
      },
      content: rollPipeline.dialog({
        dialog: "damage",
        actor: actor,
        item,
        attackBonusHits,
        automaticAttackBonus,
        sideHits,
        targetChoices,
        trickSneakHit,
        // What the attack card already recorded, so the damage dialog does not ask for it again.
        attackFacts
      })
    });
  },
  "attack-rolls.rollDamage4": actor =>
    systemDialog.input({
      window: { title: loc`Laser damage — distance` },
      rejectClose: false,
      content: `<label>${loc`Target distance (ft.)`} <input name="distanceFeet" type="number" min="0" step="any" required /></label>`
    }),
  "attack-rolls.rollDamage5": (actor, { item, options, measurement, newest }) =>
    askFollowUp(systemDialog, "cqbDamageDistance", {
      actor: actor,
      item,
      options: {
        ...options,
        knownDistanceFeet:
          measurement?.distanceFeet ?? (newest ? recordedAttackDistance(newest.flags.spycraft2) : null),
        knownDistanceFromMap: !!measurement
      }
    }),
  "attack-rolls.rollDamage6": (actor, { item, options }) =>
    askFollowUp(systemDialog, "killerInstinct", { actor: actor, item, options })
});
