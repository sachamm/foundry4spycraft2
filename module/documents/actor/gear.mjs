import { Refusal } from "../../error-notices.mjs";
import { actorPrompt } from "./prompts.mjs";
import { actorWorkflow } from "./workflows.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
/** Gear in play: mission picks, reserves, acquisitions and class gear abilities. */
import { improvisedSearchPlan, IMPROVISED_WEAPON_ROWS } from "../../rules/improvised-weapons.mjs";
import { surchargeFundingInput, unrolledPaymentFundingInput } from "../../rules/funding-input.mjs";
import { shakenRules } from "../../rules/shaken.mjs";
import { improvisationPlan } from "../../rules/class-gear.mjs";
import { missionCaliberOptions, missionCaliberPlan } from "../../rules/mission-gear.mjs";
import { masterThiefPlan } from "../../rules/class-checks.mjs";
import { queueResources } from "../../services/transactions.mjs";
import { armorGrantPlan, bigStickPlan } from "../../rules/gear.mjs";
import { loc } from "../../i18n.mjs";

export const ActorGear = Base =>
  class ActorGear extends Base {
    settleFavoredGearSession(options = {}) {
      return actorWorkflow("settleFavoredGearSession", this, options);
    }
    async useMasterThief(options = {}) {
      if (this.type !== "agent" || !this.isOwner) throw new Refusal(loc`You must own the agent using Master Thief.`);
      let input = options;
      if (!Object.keys(input).length) {
        const esc = foundry.utils.escapeHTML,
          skills = CONFIG.SPYCRAFT.classFeatures.intruder.classSkills.filter(
            key => (this.system.skillTotals?.[key]?.ranks ?? 0) >= 4
          );
        input = await actorPrompt("gear.useMasterThief", this, { skills, esc });
        if (!input) return null;
      }
      masterThiefPlan(this.system, CONFIG.SPYCRAFT, input);
      if (input.secret && !game.user?.isGM) throw new Refusal(loc`The GC resolves a secret Master Thief result.`);
      return this.useLimitedAbility(
        "masterThief",
        async () => {
          const plan = masterThiefPlan(this.system, CONFIG.SPYCRAFT, input),
            esc = foundry.utils.escapeHTML;
          return this.rollCheck(
            "@total",
            { total: plan.total },
            {
              ...plan,
              checkKind: "skill",
              resultSource: "masterThief",
              rollMode: input.secret ? "blindroll" : undefined,
              flavor: loc`Master Thief: ${esc(CONFIG.SPYCRAFT.skills[plan.skillKey].name)}${plan.focus ? ` / ${esc(plan.focus)}` : ""}`
            }
          );
        },
        { workflow: "masterThief" }
      );
    }

    async improviseCommonItem(options = {}) {
      if (this.type !== "agent" || !this.isOwner) throw new Refusal(loc`You must own the agent improvising an item.`);
      let input = options;
      if (!Object.keys(input).length) {
        input = await actorPrompt("gear.improviseCommonItem", this);
        if (!input) return null;
      }
      // Validate before charging, then repeat against fresh actor state inside the native queue.
      const id = foundry.utils.randomID();
      improvisationPlan(this.system, { ...input, id });
      return this.useLimitedAbility(
        "improvisation",
        async () => {
          const plan = improvisationPlan(
              { ...this.system, usagePeriods: this.usagePeriods },
              { ...input, id, at: Date.now() }
            ),
            esc = foundry.utils.escapeHTML;
          let item,
            recorded = false;
          try {
            [item] = await this.createEmbeddedDocuments("Item", [
              {
                name: plan.name,
                type: "gear",
                system: {
                  common: true,
                  quantity: 1,
                  weight: plan.weight,
                  caliber: 0,
                  pick: "",
                  classGearGrant: plan.stamp,
                  description: `<p>${esc(plan.description)}</p>`
                }
              }
            ]);
            await this.update({ [`system.classGearGrants.${id}`]: { ...plan.record, itemId: item.id } });
            recorded = true;
            await ChatMessage.create({
              speaker: ChatMessage.getSpeaker({ actor: this }),
              content: loc`Improvisation: ${esc(plan.name)} created with one full action and one mission use. No Gear check, reserve or action die spent.`,
              flags: {
                spycraft2: {
                  actorUuid: this.uuid,
                  checkKind: "improvisation",
                  actionDiceAllowed: false,
                  grantId: id,
                  itemUuid: item.uuid
                }
              }
            });
            return item;
          } catch (error) {
            if (item) {
              try {
                await this.deleteEmbeddedDocuments("Item", [item.id]);
              } catch (cleanupError) {
                ui.notifications.warn(
                  loc`The improvised item may still exist after a technical failure. Its mission use remains spent; ask the GC to review the item and grant before retrying.`
                );
                return item;
              }
            }
            if (recorded) await this.update({ ...Object.fromEntries([deletionEntry(`system.classGearGrants.${id}`)]) });
            throw error;
          }
        },
        { workflow: "improvisation" }
      );
    }

    async selectMissionCaliberGear(options = {}) {
      if (this.type !== "agent" || !this.isOwner)
        throw new Refusal(loc`You must own the agent to select mission gear.`);
      let input = options;
      if (!input.itemId) {
        const sources = missionCaliberOptions(this.system, [...this.items]).options,
          esc = foundry.utils.escapeHTML;
        if (!sources.length) throw new Refusal(loc`No reviewed mission-Caliber ability is available.`);
        input = await actorPrompt("gear.selectMissionCaliberGear", this, { sources, input, esc });
        if (!input) return null;
      }
      return queueResources([this], async () => {
        const plan = missionCaliberPlan(this.system, [...this.items], input),
          item = this.items.get(input.itemId),
          oldStamp = structuredClone(item.system.missionCaliberGrant ?? null);
        await item.update({ "system.missionCaliberGrant": plan.stamp });
        try {
          await this.update({ [`system.missionCaliberPicks.${plan.key}`]: plan.record });
        } catch (error) {
          await item.update({ "system.missionCaliberGrant": oldStamp });
          throw error;
        }
        return plan.record;
      });
    }

    async selectBigStickGear(options = {}) {
      if (this.type !== "agent" || !this.isOwner)
        throw new Refusal(loc`You must own the agent to select Big Stick gear.`);
      let input = options;
      if (!input.itemId) {
        const esc = foundry.utils.escapeHTML;
        input = await actorPrompt("gear.selectBigStickGear", this, { esc });
        if (!input) return null;
      }
      return queueResources([this], async () => {
        const plan = bigStickPlan(this.system, [...this.items], input),
          item = this.items.get(input.itemId),
          oldStamp = structuredClone(item.system.bigStickMissionPick ?? null);
        await item.update({ "system.bigStickMissionPick": plan.stamp });
        try {
          await this.update({ "system.bigStickMissionPick": plan.record });
        } catch (error) {
          await item.update({ "system.bigStickMissionPick": oldStamp });
          throw error;
        }
        return plan.record;
      });
    }

    async selectArmorUseGear(options = {}) {
      if (this.type !== "agent" || !this.isOwner)
        throw new Refusal(loc`You must own the agent to select Armor Use gear.`);
      let input = options;
      if (!input.itemId) {
        const esc = foundry.utils.escapeHTML;
        const armor = this.items.filter(item => item.type === "armor");
        input = await actorPrompt("gear.selectArmorUseGear", this, { armor, esc });
        if (!input) return null;
      }
      return queueResources([this], async () => {
        const plan = armorGrantPlan(this.system, [...this.items], input),
          item = this.items.get(input.itemId);
        const oldStamp = structuredClone(item.system.armorMissionGrant ?? null);
        await item.update({ "system.armorMissionGrant": plan.stamp });
        try {
          await this.update({ "system.armorMissionGrant": plan.record });
        } catch (error) {
          await item.update({ "system.armorMissionGrant": oldStamp });
          throw error;
        }
        return plan.record;
      });
    }

    async findImprovisedWeapon(options = {}) {
      if (this.type !== "agent" || !this.isOwner) return null;
      const expectedShaken = JSON.stringify(shakenRules(this.actionDiceFundingSystem));
      let input = options;
      if (!Object.keys(input).length) {
        input = await actorPrompt("gear.findImprovisedWeapon", this);
        if (!input) return null;
      }
      const plan = () => improvisedSearchPlan(this.system, { ...input, combatId: this.participatingCombat?.id ?? "" }),
        first = plan();
      const perform = async payment => {
        const fresh = plan();
        if (JSON.stringify(fresh) !== JSON.stringify(first))
          throw new Refusal(loc`The improvised search source changed before payment completed.`);
        const waiverReceipt = fresh.useMastery ? structuredClone(this.system.resourceUses?.[fresh.waiverId]) : null;
        if (fresh.useMastery && (waiverReceipt?.epoch !== fresh.combatId || waiverReceipt?.used !== 1))
          throw new Refusal(loc`The Mastery combat allowance changed before this search.`);
        const snapshot = { ...fresh, waiverReceipt };
        return this.rollCheck(
          "1d20 + @total",
          { total: fresh.bonus },
          {
            flavor: `${loc`Find an improvised weapon: Gear bonus ${fresh.baseGearBonus}${fresh.homeGearBonus ? loc` +${fresh.homeGearBonus} Personal Stash (inside home)` : ""}${fresh.basics ? loc` +3 Improvised Weapon Basics` : ""}. ${fresh.mastery ? loc`Adjacent object (Mastery); player and GC confirm the object and location` : loc`Within 4 squares; GC determines the exact object and location`}.${fresh.useMastery ? loc` Mastery waives the base action-die payment.` : ""}`}<br>${loc`Table 5.12 — ${IMPROVISED_WEAPON_ROWS.map((row, i) => `${row.minimum}${i === 4 ? "+" : "–" + (IMPROVISED_WEAPON_ROWS[i + 1].minimum - 1)}: ${row.weapons.join(" or ")}`).join("; ")}. Choose a listed weapon from the final result's row or a lower row.`}`,
            checkKind: "gear",
            checkId: "find-improvised-weapon",
            threat: 0,
            error: 0,
            cap: null,
            improvisedSearch: snapshot,
            preRollFunding: this.preRollPaymentReceipt(payment),
            validateSkillContext: () => {
              if (
                JSON.stringify(plan()) !== JSON.stringify(fresh) ||
                (fresh.useMastery &&
                  JSON.stringify(this.system.resourceUses?.[fresh.waiverId]) !== JSON.stringify(waiverReceipt))
              )
                throw new Refusal(
                  loc`The improvised search source or combat allowance changed before the check was posted.`
                );
            }
          }
        );
      };
      const paymentOptions = {
        benefitCount: 1,
        bonusPoolId: input.bonusPoolId ?? "",
        ...surchargeFundingInput(input),
        ...unrolledPaymentFundingInput(input),
        purpose: loc`Find an improvised weapon`,
        benefit: "improvisedSearch",
        expectedShaken
      };
      if (first.useMastery)
        return this.useLimitedAbility(
          first.waiverId,
          async () => {
            let started = false;
            const result = await this.payActionDiceBenefitLocked(
              0,
              payment => {
                started = true;
                return perform(payment);
              },
              paymentOptions
            );
            return started ? result : null;
          },
          { workflow: "improvisedSearch" }
        );
      return this.spendActionDiceBenefit(1, perform, paymentOptions);
    }
  };
