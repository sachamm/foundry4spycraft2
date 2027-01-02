/**
 * Lightweight synchronous getters and read-only helpers kept eager on `SpycraftActor` for `prepareData`,
 * sheet rendering, and the Compendium Browser. All async roll/action/combat workflows live in the 8 actor
 * mixins loaded on demand via `runtime-loader.mjs` / `runtime-mixins.mjs`.
 */
import { actorWorkflow } from "./workflows.mjs";
import { Refusal } from "../../error-notices.mjs";
import { loc } from "../../i18n.mjs";
import { weaponAttack } from "../../rules/gear.mjs";
import { fendTiming } from "../../rules/fend.mjs";
import { ruleName } from "../../rules/rule-name.mjs";
import { expandedUseSpecs, resolveUseSpec, manualUsePeriods } from "../../rules/manual-uses.mjs";
import { brightIdeaPoolStatus, brightIdeaLegacyReviewSpec } from "../../rules/bright-idea.mjs";
import { improvisedMasterySpec } from "../../rules/improvised-weapons.mjs";
import { resourceStatus } from "../../rules/limited-uses.mjs";
import { getActionDieSettlementReview } from "../../rules/action-die-payments.mjs";
import { unrestrictedBonusPools } from "../../rules/bonus-pools.mjs";
import { recordReplacementPatch } from "../../rules/record-patch.mjs";
import { getShakenApplicationReview, shakenSourceEntries } from "../../rules/shaken.mjs";

export const ActorSyncCore = Base =>
  class ActorSyncCore extends Base {
    get usagePeriods() {
      const periods = {
        ...(globalThis.game?.settings?.get("spycraft2", "usagePeriods") ?? {}),
        ...manualUsePeriods(this.system)
      };
      const combat = this.participatingCombat;
      if (this.system.twoWeaponStyle?.id) periods["two-weapon declaration"] = this.system.twoWeaponStyle.id;
      if (this.system.dartingStyle?.id) periods["darting declaration"] = this.system.dartingStyle.id;
      if (combat?.started) periods.combat = combat.id;
      if (combat) periods.round = `${combat.id}:${combat.round}`;
      return periods;
    }

    get limitedUseStatus() {
      const status = brightIdeaPoolStatus(this.system, this.usagePeriods);
      const mastery = improvisedMasterySpec(this.system, this.participatingCombat?.id);
      return expandedUseSpecs(
        [...(this.system.limitedUses ?? []), ...(mastery ? [mastery] : [])],
        this.system.resourceUses
      ).map(spec => {
        const value = resourceStatus(spec, status.virtualUses, this.usagePeriods);
        if (spec.workflow === "brightIdea" && status.sources.find(s => s.id === spec.id)?.used === null)
          return { ...value, remaining: 0, counterReview: true };
        return spec.workflow === "brightIdea" && status.needsReview
          ? { ...value, remaining: 0, legacyReview: true }
          : value;
      });
    }

    counterReviewSpec(id) {
      const mastery = improvisedMasterySpec(this.system, this.participatingCombat?.id);
      return id === "brightIdea"
        ? brightIdeaLegacyReviewSpec(this.system, this.usagePeriods)
        : (resolveUseSpec(this.system.limitedUses, id) ?? (mastery?.id === id ? mastery : null));
    }

    get attributeRuleContext() {
      return {
        worldTime: globalThis.game?.time?.worldTime ?? this.system.worldTime,
        mentalLeapCombats: this.system.mentalLeapCombats ?? {},
        conditionContext: this.system.conditionContext ?? {},
        mentalLeapState: this.system.mentalLeapState
      };
    }

    mentalLeapCombatContext(combat = this.participatingCombat) {
      if (!combat) return null;
      const own = combat.turns?.find(c => c.actor?.uuid === this.uuid);
      return {
        id: combat.id,
        started: combat.started,
        round: combat.round,
        turn: combat.turn,
        combatantId: own?.id,
        ownTurnIndex: combat.turns?.findIndex(c => c.id === own?.id) ?? -1
      };
    }

    get actionDiceFundingSystem() {
      return {
        ...this.system,
        ...this.attributeRuleContext,
        actorUuid: this.uuid,
        drainedBenefitPolicy: this.flags?.spycraft2?.drained ?? null,
        favoredGearSessions: this.flags?.spycraft2?.favoredGearSessions ?? {},
        favoredGearForfeits: this.flags?.spycraft2?.favoredGearForfeits ?? {},
        favoredGearSources: [...(this.items ?? [])].filter(i => ["weapon", "armor", "gear"].includes(i.type)),
        bonusPoolCombats: Object.fromEntries(
          [...(game.combats ?? [])].map(c => [c.id, { id: c.id, started: c.started, round: c.round }])
        ),
        actionDieAwardReview: this.flags?.spycraft2?.actionDieAwardReview ?? this.system.actionDieAwardReview,
        actionDiceSettlementReview: getActionDieSettlementReview(this)
      };
    }

    preRollPaymentReceipt(payment) {
      return payment
        ? {
            id:
              payment.id ??
              globalThis.foundry?.utils?.randomID?.() ??
              "preRoll-" + (this._preRollReceiptSequence = (this._preRollReceiptSequence ?? 0) + 1),
            bonusPoolId: payment.bonusPoolId,
            die: payment.die,
            count: payment.count,
            ...(payment.allocations?.length
              ? {
                  baseCost: payment.baseCost,
                  surcharge: payment.surcharge,
                  benefitCount: payment.benefitCount,
                  allocations: payment.allocations
                }
              : {}),
            ...(payment.shakenSignature ? { shakenSignature: payment.shakenSignature } : {})
          }
        : null;
    }

    actionDiceFundingControl() {
      const pools = unrestrictedBonusPools(this.actionDiceFundingSystem, this.usagePeriods).filter(p => p.available),
        esc = foundry.utils.escapeHTML,
        selected = (this.system.actionDice?.value ?? 0) > 0 ? "" : (pools[0]?.id ?? "");
      return `<label>${loc`Funding`} <select name="bonusPoolId"><option value=""${selected ? "" : " selected"}>${loc`Ordinary action dice (${this.system.actionDice?.value ?? 0})`}</option>${pools.map(p => `<option value="${esc(p.id)}"${selected === p.id ? " selected" : ""}>${loc`${esc(p.label)}: ${p.available} d${p.die}, until ${p.expiryLabel}`}</option>`).join("")}</select></label>`;
    }

    actorRecordValue(path) {
      return path.split(".").reduce((value, key) => value?.[key], this);
    }

    actorRecordRestorePatch(path, before) {
      return recordReplacementPatch(path, before, this.actorRecordValue(path));
    }

    actionDiceSurchargeControl(options = {}) {
      return (
        actorWorkflow("surchargeFundingControl", this, options) +
        (options.unrolled ? actorWorkflow("unrolledPaymentFundingControl", this) : "")
      );
    }

    get shakenSourceEntries() {
      return shakenSourceEntries(this);
    }

    get shakenApplicationReview() {
      return getShakenApplicationReview(this);
    }

    get shakenInitiativeReviews() {
      return actorWorkflow("shakenInitiativeReviews", this);
    }

    get drunkMovementTokens() {
      return this.isToken
        ? [this.token]
        : [...(game.scenes ?? [])].flatMap(scene =>
            [...scene.tokens].filter(token => token.actor?.uuid === this.uuid && token.isOwner)
          );
    }

    drunkTokenSnapshot(token) {
      const scene = token.parent,
        grid = scene.toObject().grid,
        d = scene.dimensions;
      return {
        uuid: token.uuid,
        actorUuid: token.actor?.uuid,
        isOwner: token.isOwner === true,
        x: token.x,
        y: token.y,
        width: token.width,
        height: token.height,
        sceneUuid: scene.uuid,
        grid: { type: grid.type, size: grid.size, distance: grid.distance, units: grid.units },
        sceneRect: { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight }
      };
    }

    ordinaryFatigueSources(condition) {
      if (!["fatigued", "exhausted", "drunk"].includes(condition))
        throw new Refusal(loc`Choose ordinary Fatigued, Exhausted or Drunk recovery.`);
      const own = [...this.effects];
      if ((this.appliedEffects ?? []).some(e => e.statuses.has(condition) && !own.includes(e)))
        throw new Refusal(
          loc`This condition is still supplied by an item or another source. Review that source before ordinary recovery.`
        );
      return own
        .filter(e => e.active && e.statuses.has(condition))
        .map(e => e.id)
        .sort();
    }

    resolveBrightIdeaSource(id = "") {
      const status = brightIdeaPoolStatus(this.system, this.usagePeriods);
      if (status.needsReview) {
        ui.notifications.warn(loc`The GC must allocate legacy combined Bright Idea uses on Classes first.`);
        return null;
      }
      const available = this.limitedUseStatus.filter(s => s.workflow === "brightIdea");
      const source = id ? available.find(s => s.id === id) : (available.find(s => s.remaining > 0) ?? available[0]);
      if (!source) {
        ui.notifications.warn(loc`No matching Bright Idea source is available.`);
        return null;
      }
      return source;
    }

    sensoryContext(options = {}) {
      const combatCtx = this.mentalLeapCombatContext();
      const statuses = this.statuses;
      return {
        ...options,
        spearChargeCombat: combatCtx,
        stalkingCombat: combatCtx,
        cheapShotCombat: combatCtx,
        feintCombat: combatCtx,
        tripAttackCombat: combatCtx,
        tripDefenseCombat: combatCtx,
        conveyanceBullRushCombat: combatCtx,
        bullRushAttackCombat: combatCtx,
        threatenCombat: combatCtx,
        tauntCombat: combatCtx,
        diversionCombat: combatCtx,
        taskWorldTime: game.time?.worldTime ?? null,
        maneuverCombat: combatCtx,
        inCombat: options.inCombat === true || !!this.participatingCombat,
        bound: options.override_bound === "off" ? false : options.bound === true || !!statuses?.has("bound"),
        blinded:
          options.override_blinded === "off"
            ? false
            : !!options.blinded || !!statuses?.has("blind") || !!statuses?.has("blinded"),
        deafened:
          options.override_deafened === "off"
            ? false
            : !!options.deafened || !!statuses?.has("deaf") || !!statuses?.has("deafened")
      };
    }

    weaponContext(item, options = {}) {
      const ammunition = item.system.loadedAmmoId ? this.items?.get?.(item.system.loadedAmmoId) : null;
      return {
        ...this.sensoryContext(options),
        whirlingFlankingProof:
          options.targetFlanked === true ? actorWorkflow("whirlingAttackProof", this, options) : null,
        ...(options.meleeTrick === "fend" ? { fendTiming: fendTiming(this) } : {}),
        ...(this.system.tauntBonuses?.length
          ? {
              tauntBonusActorUuid: this.uuid,
              tauntBonusCombat: this.participatingCombat
                ? { id: this.participatingCombat.id, round: this.participatingCombat.round }
                : null
            }
          : {}),
        ammunition: ammunition ? { ...ammunition.system, name: ammunition.name, ruleName: ruleName(ammunition) } : null
      };
    }

    weaponAttack(item, options = {}) {
      const hasCondOverride =
        options.override_blinded === "off" || options.override_deafened === "off" || options.override_bound === "off";
      const sys = hasCondOverride
        ? {
            ...this.system,
            conditionContext: {
              ...(this.system.conditionContext ?? {}),
              ...(options.override_blinded === "off" ? { blinded: false } : {}),
              ...(options.override_deafened === "off" ? { deafened: false } : {}),
              ...(options.override_bound === "off" ? { bound: false } : {})
            }
          }
        : this.system;
      return weaponAttack(
        sys,
        {
          ...item.system,
          favoredGearUnavailableReason: item.system.favoredGearUnavailableReason,
          id: item.id ?? item._id,
          name: item.name,
          ruleName: ruleName(item)
        },
        CONFIG.SPYCRAFT,
        this.type,
        this.weaponContext(item, options)
      );
    }
  };
