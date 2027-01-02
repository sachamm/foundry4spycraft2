import { esc } from "../../html.mjs";
import { actorPrompt } from "./prompts.mjs";
import { actorWorkflow } from "./workflows.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
import { classFeatureLevels } from "../../rules/class-features.mjs";
/** Skill and Knowledge checks, and the class abilities resolved through them. */
import { checkFocus } from "../../rules/check-identity.mjs";
import { formatRange } from "../../rules/outcome-labels.mjs";
import { refuse, refuseStep, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import { orderSkillChecks, gearMark } from "../../rules/skill-check-order.mjs";
import { rollPipeline } from "../../rolls/index.mjs";
import { oneHandManeuverUseProof } from "../../rules/maneuver-actions.mjs";
import { actionDieBenefitQuote } from "../../rules/benefit-payments.mjs";
import { surchargeFundingInput, unrolledPaymentFundingInput } from "../../rules/funding-input.mjs";
import { restraintSourceSnapshot } from "../../rules/restraints.mjs";
import { hasFinalDeduction, finalDeductionStudy, finalDeductionPlan } from "../../rules/final-deduction.mjs";
import { globalSearchSource, globalSearchPlan } from "../../rules/global-search.mjs";
import { littleDetailsSource } from "../../rules/little-details.mjs";
import { breakthroughPlan, nestPlan } from "../../rules/breakthrough.mjs";
import { brightIdeaPoolStatus } from "../../rules/bright-idea.mjs";
import { difficultSkillBonusPlan, checkBonusPool } from "../../rules/bonus-pools.mjs";
import { queueResources, isResourceLock } from "../../services/transactions.mjs";
import { resourceStatus, resourceUsePlan } from "../../rules/limited-uses.mjs";
import { oneWarningUse } from "../../rules/limited-tricks.mjs";
import { resolveKnowledgeCheck } from "../../rules/knowledge.mjs";
import { equipmentCategory, possessionUnavailable, cleanAndPolishedApplies } from "../../rules/gear.mjs";
import { skillGearDefault, parseGearTags } from "../../rules/skill-gear.mjs";
import { stoneColdSkillPlan } from "../../rules/stone-cold.mjs";
import { resolveSkillCheck } from "../../rules/skills.mjs";
import {
  ALL_ABILITIES,
  improvisedSkillCheck,
  usualCheckForSkill,
  resolveSkillDefaults,
  variableErrorSpec,
  activeOrSecretSpec,
  gearRequirementKey,
  isConsumableGearRequirement
} from "../../rules/skill-defaults.mjs";
import { buildSkillRollAudit, sanitizePublicRollAudit } from "../../rules/skill-audit.mjs";
import { loc } from "../../i18n.mjs";
import { knowledgeCheckBreakdown, skillCheckBreakdown } from "../../rules/bonus-breakdown.mjs";

/** Requirement-scoped scene gear memory (`actorUuid:sceneId` -> `{ [reqKey]: "available"|"missing" }`). */
const sceneGearStore = new Map();

export function getSceneGearMemory(actorUuid, sceneId) {
  const key = `${actorUuid ?? ""}:${sceneId ?? ""}`;
  return sceneGearStore.get(key) ?? null;
}

export function rememberSceneGear(actorUuid, sceneId, requirement, status) {
  if (!actorUuid || !["available", "missing"].includes(status)) return;
  if (isConsumableGearRequirement(requirement)) return;
  const key = `${actorUuid}:${sceneId ?? ""}`;
  const reqKey = gearRequirementKey(requirement);
  if (!reqKey) return;
  const entry = sceneGearStore.get(key) ?? Object.create(null);
  entry[reqKey] = status;
  sceneGearStore.set(key, entry);
}

const OPPONENT_FIELD_MAP = Object.freeze({
  feint: ["feintOpponentUuid", "feintOpponentName"],
  "resist-feint": ["feintOpponentUuid", "feintOpponentName"],
  trip: ["tripAttackOpponentUuid", "tripAttackOpponentName"],
  "counter-trip": ["tripAttackOpponentUuid", "tripAttackOpponentName"],
  "resist-trip": ["tripOpponentUuid", "tripOpponentName"],
  "bull-rush": ["bullRushAttackOpponentUuid", "bullRushAttackOpponentName"],
  "resist-bull-rush": ["bullRushOpponentUuid", "bullRushOpponentName"],
  threaten: ["threatenOpponentUuid", "threatenOpponentName"],
  "resist-threaten": ["threatenOpponentUuid", "threatenOpponentName"],
  taunt: ["tauntOpponentUuid", "tauntOpponentName"],
  "resist-taunt": ["tauntOpponentUuid", "tauntOpponentName"],
  diversion: ["diversionOpponentUuid", "diversionOpponentName"],
  "resist-diversion": ["diversionOpponentUuid", "diversionOpponentName"],
  tire: ["tireOpponentUuid", "tireOpponentName"],
  grapple: ["grappleOpponentUuid", "grappleOpponentName"],
  "restraint-escape": ["grappleOpponentUuid", "grappleOpponentName"]
});

/** Map an auto-bound visible target into the specific maneuver opponent fields expected by rule contributors. */
function opponentFieldsForCheck(checkId, opponent) {
  if (!opponent?.uuid && !opponent?.name) return {};
  const pair = OPPONENT_FIELD_MAP[checkId];
  if (!pair) return {};
  const [uuidField, nameField] = pair;
  const patch = {};
  if (opponent.uuid) patch[uuidField] = opponent.uuid;
  if (opponent.name) patch[nameField] = opponent.name;
  if (checkId === "threaten" || checkId === "resist-threaten") patch.threatenOpponentConfirmed = true;
  return patch;
}

/** Extract an already-answered opponent from input fields for a given check. */
function extractOpponentFromInput(input, checkId) {
  if (input?.explicitOpponent && (input.explicitOpponent.uuid || input.explicitOpponent.name)) {
    return {
      uuid: String(input.explicitOpponent.uuid ?? ""),
      name: String(input.explicitOpponent.name ?? "")
    };
  }
  const pair = OPPONENT_FIELD_MAP[checkId];
  if (!pair) return null;
  const [uuidField, nameField] = pair;
  const uuid = String(input?.[uuidField] ?? "").trim();
  const name = String(input?.[nameField] ?? "").trim();
  return uuid || name ? { uuid, name } : null;
}

/** Visibility filter using app-layer `tokenSeen()` when registered, with safe hidden/visible fallback. */
function isQuickTargetVisible(token) {
  if (!token) return false;
  try {
    return actorWorkflow("tokenSeen", token) === true;
  } catch {
    return !(token.document?.hidden === true || token.hidden === true || token.visible === false);
  }
}

/** The check list's gear note: every check that asks the gear question says so, naming the kit (UX3-05, XP9-05). */
function gearSuffix(check) {
  const mark = gearMark(check);
  if (!mark) return "";
  return ` · ${
    mark.only
      ? mark.kit
        ? loc`needs ${esc(mark.kit)}`
        : loc`needs gear`
      : mark.kit
        ? loc`asks about ${esc(mark.kit)}`
        : loc`asks about gear`
  }`;
}

/** Plan fields a skill check records as the rules returned them. */
const SKILL_PLAN_FIELDS = [
  "directedBenefit",
  "skillTiming",
  "grappleFeats",
  "dispositionSkill",
  "campaignSkillChecks",
  "campaignSkillDCPolicy",
  "stalkingStance",
  "feint",
  "meleeSkillFeats",
  "conveyanceBullRush",
  "bullRushAttack",
  "bullRushDefense",
  "tumblePath",
  "tripAttack",
  "tripDefense",
  "fallDistance",
  "balanceSurface",
  "hideCircumstances",
  "detectionObserver",
  "hideMovement",
  "targetSkillEffect",
  "rankSynergyFeats",
  "stoneCold",
  "threaten",
  "taunt",
  "diversion",
  "bugConcealment",
  "documentation",
  "analysisTask",
  "trackingFeat",
  "trackingMasteryTask",
  "forensicGenius",
  "closedCourseFeat",
  "wheelFeat",
  "practiceFeat",
  "fundedTaking",
  "terrainFeat",
  "pursuitFeat",
  "professionalFeat",
  "contactFeat",
  "polyglot",
  "charmer",
  "cardSharkProfession",
  "appearanceModifiers",
  "hardCore",
  "weaponFocusWork",
  "skillBonusCondition",
  "gamblingDice",
  "threat",
  "error",
  "cap",
  "rollMode",
  "actionDiceAllowed",
  "practiceMakesPerfect",
  "criticalFailureCostIncrease",
  "crossCheck",
  "cunningPlan",
  "attributeSubstitution",
  "localHeroOpposition",
  "terrain",
  "senses",
  "sensoryConditions",
  "tracking",
  "gcTakingPermissionConfirmed",
  "ambush",
  "underwaterContext",
  "qualityChecks",
  "medical",
  "skillTags",
  "skillGear",
  "fogSmoke",
  "ambientLight",
  "nest",
  "breakthrough",
  "grappleFeats"
];

/** Plan fields whose sources have to be the same when the check is posted as when it was planned. */
const GUARDED_SKILL_FIELDS = [
  "grappleFeats",
  "skillTiming",
  "dispositionSkill",
  "campaignSkillChecks",
  "stalkingStance",
  "feint",
  "meleeSkillFeats",
  "conveyanceBullRush",
  "bullRushAttack",
  "bullRushDefense",
  "tumblePath",
  "tripDefense",
  "fallDistance",
  "balanceSurface",
  "hideCircumstances",
  "detectionObserver",
  "hideMovement",
  "targetSkillEffect",
  "rankSynergyFeats",
  "stoneCold",
  "threaten",
  "taunt",
  "diversion",
  "bugConcealment",
  "documentation",
  "analysisTask",
  "trackingFeat",
  "trackingMasteryTask",
  "forensicGenius",
  "closedCourseFeat",
  "wheelFeat",
  "practiceFeat",
  "fundedTaking",
  "terrainFeat",
  "pursuitFeat",
  "professionalFeat",
  "contactFeat",
  "polyglot",
  "charmer",
  "cardSharkProfession",
  "appearanceModifiers",
  "hardCore",
  "gamblingDice"
];
const guardedFacts = plan =>
  JSON.stringify([
    ...GUARDED_SKILL_FIELDS.map(field => plan[field]),
    plan.skillGear?.toolShedKit,
    plan.directedBenefit
  ]);
const hasGuardedFacts = plan =>
  Object.hasOwn(plan, "campaignSkillChecks") ||
  !!plan.directedBenefit ||
  GUARDED_SKILL_FIELDS.some(field => plan[field]) ||
  !!plan.skillGear?.toolShedKit;

/** Put a refused dialog's entries back: each named field takes the value that was sent, and its fold is opened. */
export function restoreDraft(root, draft, { preserveMethod = false } = {}) {
  for (const field of root?.querySelectorAll?.("[name]") ?? []) {
    // The way of rolling is what was refused as often as not (taking 20 in a fight): it starts over unless replaying.
    if (!(field.name in draft) || field.type === "hidden" || (field.name === "method" && !preserveMethod)) continue;
    const value = draft[field.name];
    if (field.type === "checkbox") {
      if (field.checked === !!value) continue;
      field.checked = !!value;
    } else if (field.type === "radio") {
      if (field.checked === (String(value) === field.value)) continue;
      field.checked = String(value) === field.value;
    } else {
      if (value == null || String(field.value) === String(value)) continue;
      // A choice the chosen check does not allow (Cha for a Diversion's Dex) is not put back over the one it does.
      if ([...(field.options ?? [])].some(option => option.value === String(value) && option.disabled)) continue;
      field.value = String(value);
    }
    field.closest?.("details")?.setAttribute?.("open", "");
    field.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
}

/** Whether a check is one side of an opposed action, which names its opponent in the dialog. */
const needsOpponent = check => check?.role === "attacker" || check?.role === "defender";

export const ActorSkillRolls = Base =>
  class ActorSkillRolls extends Base {
    async rollSkill(key, ability = null, options = {}) {
      if (options.tripCounter)
        actorWorkflow("validateTripCounterIntent", this, options.tripCounter, options.tripCounterLease);
      const restraintRollSource = restraintSourceSnapshot(this),
        restraintRollSize = this.system.size;
      const skill = this.system.skillTotals?.[key];
      const optionalRules = game.settings?.get("spycraft2", "linguistics") ? ["linguistics"] : [];
      // Open checks first, with synthetic General / improvised check available at the end (Spycraft 2.0 p.87).
      const rawChecks = rollPipeline.skillChecks(
        { actor: this, checkKind: "skill", skillKey: key, options, optionalRules },
        CONFIG.SPYCRAFT.skills[key]?.checks ?? []
      );
      const checks = orderSkillChecks([
        ...rawChecks,
        ...(rawChecks.some(c => c.id === "general") ? [] : [improvisedSkillCheck(skill)])
      ]);
      if (!skill || !checks.length) return null;
      let input = options;
      let askedHere = false;
      const quickAssumptions = [...(options.quickAssumptions ?? [])];
      const memoryKey = actorWorkflow("choiceKey", "skill", this, key);
      // A remembered gear answer holds for the scene it was given in only: gear on hand changes with the scene. The
      // play scene counts (the GC's Next scene), not the map on view.
      const sceneId = String(this.system.usagePeriods?.scene ?? globalThis.game?.scenes?.viewed?.id ?? "");
      const kept = actorWorkflow("rememberedChoices", memoryKey);
      if (kept?.gearStatus && (kept.gearScene ?? "") !== sceneId) {
        const { gearStatus: _stale, gearScene: _scene, gearCheck: _check, ...rest } = kept;
        actorWorkflow("rememberChoices", memoryKey, rest);
      }
      // Use the same current rules before closing the dialog and again before posting the check.
      const planFor = (values, check, gear) =>
        resolveSkillCheck(this.system, key, check, {
          ...this.sensoryContext(values),
          ...actorWorkflow("feintTargetInput", values, this),
          ...actorWorkflow("tripAttackTargetInput", values, this, { key, check }),
          ...actorWorkflow("tripDefenseTargetInput", values, this, { key, check }),
          ...actorWorkflow("targetSkillContext", values, key),
          ...actorWorkflow("maneuverFacts", this, values, check).patch,
          ...actorWorkflow(
            "dispositionSkillContext",
            { ...values, combatPersuasion: options.combatPersuasion },
            key,
            this
          ),
          ...actorWorkflow("detectionObserverContext", values),
          gearItem: gear,
          weaponWorkItem: values.weaponWork === true ? this.items?.get?.(values.weaponWorkItemId) : null,
          grappleConversionWeapon: this.items?.get?.(values.grappleConversionWeaponId),
          gearCategory: equipmentCategory(gear),
          optionalRules,
          directedBenefitId: values.directedBenefitId,
          directedAttemptId: values.directedAttemptId,
          directedTaskConfirmed: values.directedTaskConfirmed,
          directedUseTutorBonus: values.directedUseTutorBonus,
          directedTeaching: options.directedTeaching,
          ability: values.ability ?? ability,
          gearStatuses: values.gearStatuses ?? options.gearStatuses ?? null,
          overrideRuleBlocks: values.overrideRuleBlocks === true,
          abilityOverride:
            values.abilityOverride === true ||
            options.abilityOverride === true ||
            (askedHere && Boolean(values.ability && !check.attributes.includes(values.ability))),
          customMode: values.customMode ?? options.customMode ?? "",
          improvisedNote: values.improvisedNote ?? options.improvisedNote ?? "",
          baseErrorOverride: values.baseErrorOverride ?? options.baseErrorOverride ?? null
        });
      // A check with no plan at all is a fault in the character's figures, never a silent stop: the player is told
      // which check and which total, and what to do.
      const noPlanReason = check =>
        loc`${check.name} can’t be rolled: ${this.name} has no ${skill.name} total with ${check.attributes.join("/").toUpperCase()}. Close and reopen the sheet, then try again; if it still fails, tell the GC.`;
      const validate = raw => {
        const values = rollPipeline.read({ dialog: "skill", actor: this, key }, raw),
          check = checks.find(c => c.id === values.check),
          gear = values.gearItem ? this.items?.get?.(values.gearItem) : null;
        if (!check) return { reason: loc`Choose a skill check.`, field: "check" };
        if (options.combatPersuasion && (check.id !== "persuasion" || key !== "impress"))
          return { reason: loc`Combat persuasion requires an Impress/Persuasion check.`, field: "check" };
        if (
          values.gearItem &&
          (!gear ||
            !["weapon", "armor", "gear"].includes(gear.type) ||
            isResourceLock(gear) ||
            gear.system.reserve ||
            gear.system.destroyed ||
            gear.system.quantity === 0 ||
            possessionUnavailable(gear.system))
        )
          return { reason: loc`Choose available gear being used for this check.`, field: "gearItem" };
        if (
          values.weaponWork === true &&
          values.weaponWorkItemId &&
          this.items?.get?.(values.weaponWorkItemId)?.type !== "weapon"
        )
          return {
            reason: loc`Choose a target weapon/model or confirm its specifications again.`,
            field: "weaponWorkItemId"
          };
        if (check.id === "restraint-escape") {
          if (restraintRollSource.sources.length > 1 && values.grappleAllSourcesConfirmed !== true)
            return {
              reason: loc`Confirm which restraint sources belong to this grapple before rolling.`,
              field: "grappleAllSourcesConfirmed"
            };
          if (this.system.size !== restraintRollSize) return loc`Size changed while choosing this grapple check.`;
          if (JSON.stringify(restraintSourceSnapshot(this)) !== JSON.stringify(restraintRollSource))
            return loc`The grapple sources changed while choosing this check.`;
        }
        if (
          variableErrorSpec(key, check.id) &&
          Object.hasOwn(values, "baseErrorOverride") &&
          values.baseErrorOverride !== "pending" &&
          !Number.isFinite(values.baseErrorOverride) &&
          !values.overrideRuleBlocks
        ) {
          return {
            reason: loc`Enter the base error range or type "pending" before rolling.`,
            field: "baseErrorOverride"
          };
        }
        if (
          activeOrSecretSpec(key, check.id) &&
          Object.hasOwn(values, "customMode") &&
          !values.customMode &&
          !values.overrideRuleBlocks
        ) {
          return {
            reason: loc`Choose whether this check is Active or Secret before rolling.`,
            field: "customMode"
          };
        }
        try {
          const result = planFor(
            {
              ...values,
              ...(values.ability && !check.attributes.includes(values.ability) ? { abilityOverride: true } : {})
            },
            check,
            gear
          );
          if (!result) return { reason: noPlanReason(check), field: "check" };
          if (result.blocked && result.skillGear?.autoFail) return null;
          if (!result.blocked) return null;
          return result.blockedReason;
        } catch (error) {
          return error.message;
        }
      };
      if (input.quick) {
        // Unified quick-roll resolver: handles explicit sub-checks, GC requests (`initialCheck`), curated usual
        // checks, per-requirement gear (fixing the explicit-check bypass), single visible target auto-bind, and
        // 1-question micro-popovers when a single consequential fact is unresolved.
        const saved = actorWorkflow("rememberedChoices", memoryKey) ?? {};
        const sceneMemory = getSceneGearMemory(this.uuid, sceneId);
        const requestedCheckId = input.check || input.initialCheck || "";
        const explicitOpponent = extractOpponentFromInput(input, requestedCheckId);
        // Revalidate any explicit opponent against live scene/target tokens so a newly hidden token cannot be used.
        if (explicitOpponent?.uuid) {
          const liveCandidates = [
            ...(globalThis.game?.user?.targets ?? []),
            ...(globalThis.canvas?.tokens?.placeables ?? [])
          ];
          const liveMatch = liveCandidates.find(t => t?.actor?.uuid === explicitOpponent.uuid);
          if (liveMatch && !isQuickTargetVisible(liveMatch)) {
            return refuse(loc`That opponent is no longer in view. Choose one of the listed opponents.`);
          }
        }
        const defaults = resolveSkillDefaults({
          system: this.system,
          items: this.items,
          checks,
          skillKey: key,
          explicitCheck: input.check || "",
          initialCheck: input.initialCheck || "",
          explicitAbility: ability || input.ability || "",
          explicitFocus: input.focus || "",
          focusAnswered: input.focusAnswered === true,
          explicitMode: input.customMode || "",
          explicitBaseError: input.baseErrorOverride ?? null,
          explicitGearStatuses: input.gearStatuses ?? null,
          explicitOpponent,
          opponentAnswered: input.opponentAnswered === true || Boolean(explicitOpponent),
          opponentDeferred: input.opponentDeferred === true,
          quick: true,
          sceneGearMemory: sceneMemory,
          targets: globalThis.game?.user?.targets ?? [],
          actorUuid: this.uuid,
          tokenSeenFn: isQuickTargetVisible
        });
        if (!defaults) {
          return refuse(
            loc`That ${skill.name} check is no longer available to ${this.name}. Open ${skill.name} and choose another check.`
          );
        }
        if (defaults.openMenuInstead) {
          if (typeof options.onOpenMenu === "function") {
            options.onOpenMenu();
            return null;
          }
          return this.rollSkill(key, ability, { ...options, quick: false });
        }
        const selectedCheck = defaults.check;
        const checkId = selectedCheck.id;
        // Backwards compatibility with legacy per-skill scene gear memory when no requirement memory exists yet.
        const hasExplicitCheck = Boolean(input.check || input.initialCheck);
        const legacySceneMatch =
          !sceneMemory &&
          !!saved.gearStatus &&
          (saved.gearScene ?? "") === sceneId &&
          (saved.gearCheck ?? saved.check ?? "") === checkId &&
          (hasExplicitCheck || !saved.check || saved.check === checkId);
        const stoneCold = stoneColdSkillPlan(this.system, key, selectedCheck);
        const effectiveQuickCheck = stoneCold?.waived
          ? { ...selectedCheck, tags: stoneCold.tagsAfter ?? [] }
          : selectedCheck;
        const gearDefault = legacySceneMatch
          ? skillGearDefault(effectiveQuickCheck, this.items, {
              rememberedStatus: saved.gearStatus ?? "",
              rememberedSceneMatch: true,
              system: this.system
            })
          : defaults.gear;
        for (const note of defaults.quickAssumptions) {
          if (!quickAssumptions.includes(note)) quickAssumptions.push(note);
        }
        const unresolvedNeedsDecision =
          !defaults.quickCanRoll &&
          !(legacySceneMatch && gearDefault?.quickCanRoll && defaults.unresolved.every(u => u.kind === "gear"));
        const autoOpponent = defaults.opponent ? opponentFieldsForCheck(checkId, defaults.opponent) : {};
        // Preserve legacy saved Hail Mary flags when caller didn't pass an explicit sub-check (test-closed-course).
        const legacyHailMary = !hasExplicitCheck
          ? {
              ...(saved.hailMaryUntrained ? { hailMaryUntrained: true } : {}),
              ...(saved.hailMaryUncap ? { hailMaryUncap: true } : {}),
              ...(saved.hailMaryActive ? { hailMaryActive: true } : {})
            }
          : {};
        const quickDraft = {
          ...options,
          ...legacyHailMary,
          ...autoOpponent,
          check: checkId,
          ability: ability || input.ability || defaults.ability,
          ...(input.abilityOverride ? { abilityOverride: true } : {}),
          ...(input.secret === true ? { secret: true } : {}),
          focus: input.focus || defaults.focus || "",
          ...(input.focusAnswered === true ? { focusAnswered: true } : {}),
          ...(defaults.resolvedMode && defaults.resolvedMode !== selectedCheck.mode
            ? { customMode: defaults.resolvedMode }
            : {}),
          ...(input.baseErrorOverride !== null && input.baseErrorOverride !== undefined
            ? { baseErrorOverride: input.baseErrorOverride }
            : {}),
          method: "roll",
          ...(gearDefault?.required
            ? {
                gearStatus: gearDefault.gearStatus,
                gearStatuses: gearDefault.gearStatuses,
                ...(gearDefault.gearItemId ? { gearItem: gearDefault.gearItemId } : {}),
                gearFromThisScene: gearDefault.fromThisScene,
                gearConfirmed: input.gearConfirmed === true || gearDefault.explicitlyConfirmed === true
              }
            : {})
        };
        const hasUnbypassableUnresolved = defaults.unresolved.some(u =>
          ["variableError", "mode", "dualAbility"].includes(u.kind)
        );
        if (unresolvedNeedsDecision && (!input.overrideRuleBlocks || hasUnbypassableUnresolved)) {
          if (defaults.microQuestion && typeof options.onMicroQuestion === "function") {
            return options.onMicroQuestion(defaults);
          }
          return this.rollSkill(key, ability || defaults.ability, {
            ...options,
            check: undefined,
            quick: false,
            initialCheck: checkId,
            draft: quickDraft
          });
        }
        input = quickDraft;
      }
      if (!input.check) {
        // The error range shown is the one that will apply to this agent (untrained, gear and the like), not the
        // printed one; a plan that cannot be worked out yet falls back to the printed range.
        const stored = this.system.focusTotals?.[key] ?? this.system.focuses?.[key] ?? [];
        const ownedFocus =
          (Array.isArray(stored) ? stored : Object.keys(stored ?? {}))
            .map(focus => String(focus?.name ?? focus ?? "").trim())
            .find(Boolean) ?? "";
        const errorWith = (check, focus) => {
          try {
            const planned = planFor({ ...options, check: check.id, method: "roll", focus }, check, null);
            return Number.isFinite(planned?.error) ? planned.error : check.error;
          } catch {
            return check.error;
          }
        };
        // With an owned focus first, as the dialog offers it; when leaving the focus out widens the range, both are
        // said, so the line stays true whatever is picked in the focus field.
        const errorLine = check => {
          const focus = options.focus || ownedFocus,
            withFocus = errorWith(check, focus),
            without = focus ? errorWith(check, "") : withFocus;
          return without !== withFocus
            ? loc`error range ${formatRange("error", withFocus)} (${formatRange("error", without)} without a focus)`
            : loc`error range ${formatRange("error", withFocus)}`;
        };
        const curatedDefault = usualCheckForSkill(this.system, key, checks);
        const defaultCheckId = options.initialCheck || curatedDefault?.id || checks[0]?.id || "";
        const choices = checks
          .map(
            check =>
              // The option is the check's name; its mechanics show under the select for whichever one is chosen.
              `<option value="${check.id}" data-detail="${esc(loc`${check.attributes.join("/").toUpperCase()} · ${check.mode} · ${errorLine(check)}`)}"${defaultCheckId === check.id ? " selected" : ""}>${esc(check.name)}${gearSuffix(check)}</option>`
          )
          .join("");
        // Offer ALL 6 attributes (Usual for this skill first, Other attributes second) so the PC is never locked out.
        const initialSelectedCheck = checks.find(c => c.id === defaultCheckId) ?? checks[0];
        const usualAbilities = initialSelectedCheck?.attributes ?? skill.abilities ?? ALL_ABILITIES;
        const otherAbilities = ALL_ABILITIES.filter(a => !usualAbilities.includes(a));
        const selectedAbility = ability || usualAbilities[0] || skill.ability;
        const optHtml = list =>
          list
            .map(a => `<option value="${a}"${a === selectedAbility ? " selected" : ""}>${a.toUpperCase()}</option>`)
            .join("");
        const abilities = otherAbilities.length
          ? `<optgroup label="${esc(loc`Usual for this check`)}" data-sc2-usual-abilities>${optHtml(usualAbilities)}</optgroup><optgroup label="${esc(loc`Other attributes`)}" data-sc2-other-abilities>${optHtml(otherAbilities)}</optgroup>`
          : optHtml(usualAbilities);
        input = await actorPrompt("skill-rolls.rollSkill", this, {
          skill,
          validate,
          abilities,
          choices,
          esc,
          key,
          options,
          restraintRollSource,
          memoryKey,
          checks,
          sceneId
        });
        if (!input) {
          await options.onDrainedRecoveryContextCancelled?.();
          return null;
        }
        // Remember scene-scoped gear answers independently per requirement (skipping consumables like Upgrade or Per Sport).
        const pickedCheck = checks.find(c => c.id === input.check);
        if (pickedCheck) {
          const perReq = Object.fromEntries(
            Object.entries(input)
              .filter(([field, val]) => field.startsWith("gearReq:") && typeof val === "string")
              .map(([field, val]) => [field.slice("gearReq:".length), val])
          );
          const statusMap = Object.keys(perReq).length ? perReq : (input.gearStatuses ?? null);
          if (statusMap && Object.keys(statusMap).length) {
            for (const tag of parseGearTags(pickedCheck)) {
              const st = statusMap[gearRequirementKey(tag.requirement)];
              if (st === "available" || st === "missing") rememberSceneGear(this.uuid, sceneId, tag.requirement, st);
            }
          } else if (input.gearStatus && input.gearStatus !== "unknown") {
            for (const tag of parseGearTags(pickedCheck)) {
              rememberSceneGear(this.uuid, sceneId, tag.requirement, input.gearStatus);
            }
          }
        }
        // Keep legacy focus/gear scene memory in sync for callers reading rememberedChoices.
        if (pickedCheck?.role !== "defender")
          actorWorkflow("rememberChoices", memoryKey, {
            check: input.check,
            ability: input.ability,
            method: input.method,
            ...(input.gearStatus && input.gearStatus !== "unknown"
              ? { gearStatus: input.gearStatus, gearScene: sceneId, gearCheck: input.check }
              : {}),
            ...(input.focus ? { focus: input.focus } : {})
          });
        askedHere = true;
      }
      // Field coercion and lookups registered for this dialog (module/rolls/dialogs/skill.mjs and rule modules).
      input = rollPipeline.read({ dialog: "skill", actor: this, key }, input);
      const check = checks.find(c => c.id === input.check);
      if (options.combatPersuasion && (check?.id !== "persuasion" || key !== "impress"))
        return refuse(loc`Combat persuasion requires an Impress/Persuasion check.`);
      const gearItem = input.gearItem ? this.items?.get?.(input.gearItem) : null;
      const workTarget = () =>
        input.weaponWork === true && input.weaponWorkItemId ? this.items?.get?.(input.weaponWorkItemId) : null;
      if (input.weaponWork === true && input.weaponWorkItemId && workTarget()?.type !== "weapon")
        return refuse(loc`Choose a target weapon/model or confirm its specifications again.`);
      if (
        input.gearItem &&
        (!gearItem ||
          !["weapon", "armor", "gear"].includes(gearItem.type) ||
          isResourceLock(gearItem) ||
          gearItem.system.reserve ||
          gearItem.system.destroyed ||
          gearItem.system.quantity === 0 ||
          possessionUnavailable(gearItem.system))
      )
        return refuse(loc`Choose available gear being used for this check.`);
      if (
        check?.id === "restraint-escape" &&
        restraintRollSource.sources.length > 1 &&
        input.grappleAllSourcesConfirmed !== true
      )
        throw new Refusal(loc`Confirm which restraint sources belong to this grapple before rolling.`);
      if (check?.id === "restraint-escape" && this.system.size !== restraintRollSize)
        throw new Refusal(loc`Size changed while choosing this grapple check.`);
      if (
        check?.id === "restraint-escape" &&
        JSON.stringify(restraintSourceSnapshot(this)) !== JSON.stringify(restraintRollSource)
      )
        throw new Refusal(loc`The grapple sources changed while choosing this check.`);
      // The check as the rules resolve it for what was entered, with the gear currently in hand.
      const plan = gear => planFor(input, check, gear);
      // A check asked for by name that this character no longer has (a feat was lost, say) is said, not dropped.
      if (!check)
        return refuse(
          loc`That ${skill.name} check is no longer available to ${this.name}. Open ${skill.name} and choose another check.`
        );
      let result = plan(gearItem);
      if (!result) return refuse(noPlanReason(check));
      if (result.blocked) {
        const quickAsks =
          options.quick && ((input.gearStatus !== "available" && !!gearMark(check)) || needsOpponent(check));
        // Row 6 (W1.8a): Missing Gear Only posts an automatic-failure chat card instead of refusing with a toast
        // (p.101), including on Shift-click when answered "missing" in the same scene (`gearFromThisScene`) or
        // explicitly confirmed via the micro-question (`gearConfirmed`).
        if (
          result.skillGear?.autoFail &&
          !input.overrideRuleBlocks &&
          !(
            quickAsks &&
            !input.gearFromThisScene &&
            !input.gearConfirmed &&
            !askedHere &&
            !options.reopened &&
            globalThis.document?.body
          ) &&
          typeof globalThis.ChatMessage?.create === "function"
        ) {
          const autoFailAudit = buildSkillRollAudit({
            source: options.source || (options.quick ? "quick" : "dialog"),
            skillKey: key,
            skillName: skill.name,
            check,
            plan: result,
            input,
            quick: Boolean(options.quick),
            quickAssumptions,
            requestedCheck: options.requestedCheck || "",
            requestedAbility: options.requestedAbility || ""
          });
          const autoFailData = {
            speaker: globalThis.ChatMessage.getSpeaker?.({ actor: this }) ?? {},
            flavor: `${esc(skill.name)} (${esc(check.name)}) — ${loc`Automatic failure`}`,
            content: `<div class="spycraft2 chat-note"><p><b>${loc`Automatic failure (Gear Only, p.101)`}</b></p><p>${esc(result.skillGear.notes.join(" "))}</p></div>`,
            flags: {
              spycraft2: {
                checkKind: "skill",
                actorUuid: this.uuid,
                skillKey: key,
                checkId: check.id,
                autoFail: true,
                skillGear: result.skillGear,
                rollAudit: sanitizePublicRollAudit(autoFailAudit, { actorType: this.type }),
                ...(options.checkRequestId ? { checkRequestId: options.checkRequestId } : {})
              }
            }
          };
          const autoFailMode = result.rollMode ?? options.rollMode;
          if (autoFailMode && typeof globalThis.ChatMessage.applyRollMode === "function") {
            globalThis.ChatMessage.applyRollMode(autoFailData, autoFailMode);
          } else if (autoFailMode === "blindroll" || autoFailMode === "gmroll") {
            const gms =
              typeof globalThis.game?.users?.filter === "function"
                ? globalThis.game.users.filter(u => u.isGM).map(u => u.id)
                : [];
            autoFailData.whisper = gms;
            if (autoFailMode === "blindroll") autoFailData.blind = true;
          } else if (autoFailMode === "selfroll" && globalThis.game?.user?.id) {
            autoFailData.whisper = [globalThis.game.user.id];
          }
          return globalThis.ChatMessage.create(autoFailData);
        }
        const refused = refuse(result.blockedReason);
        // A check refused for what was entered comes back once on the same check, so the missing part can be filled
        // in without starting over from the sheet.
        // A quick roll refused for a missing answer opens the dialog on that check too, with the question in view
        // (XP9-04).
        // Only the gear question and one side of an opposed action are such: any other refusal stays a refusal.
        // A quick roll never knows the opponent (it is not remembered), so the dialog that names one opens whatever
        // the first reason given was. A quick attack with no single target opens its dialog the same way.
        // A remembered "No" counts too: the gear may be in hand by now, and the dialog is where to say so.
        if ((!askedHere && !quickAsks) || options.reopened || !globalThis.document?.body) return refused;
        return this.rollSkill(key, ability, {
          ...options,
          check: undefined,
          quick: false,
          initialCheck: input.check,
          reopened: true,
          draft: input
        });
      }
      if (!result.actionDiceCost) {
        const split = unrolledPaymentFundingInput(input),
          fee = surchargeFundingInput(input);
        if (split.allocations !== undefined || fee.surchargeAllocations !== undefined) {
          try {
            actionDieBenefitQuote(this, { baseCost: 0, benefitCount: 0, ...split, ...fee });
          } catch (error) {
            return refuseOrThrow(error);
          }
        }
      }
      if (input.iCanSwim === true) {
        const allocation = await this.spendDeferredSkillPoints(key, {
          ...(input.deferredSkillPoints ?? {}),
          beforeSkillCheckConfirmed: true
        });
        if (!allocation || allocation.review) return null;
        result = plan(gearItem);
        if (!result || result.blocked) return refuse(result?.blockedReason ?? loc`This check is no longer available.`);
      }

      if (input.breakthrough)
        breakthroughPlan(this.system, this.items, CONFIG.SPYCRAFT, result, {
          sourceAbility: input.breakthroughAbility,
          modifier: input.modifier
        });
      if (input.nest)
        nestPlan(this.system, CONFIG.SPYCRAFT, result, {
          skillKey: key,
          checkId: check.id,
          halfCoverConfirmed: input.nestHalfCoverConfirmed,
          sourceAbility: input.nestAbility,
          breakthrough: !!input.breakthrough
        });
      const additionalUses = [
        ...(oneWarningUse(this.system, result.threaten) ? [oneWarningUse(this.system, result.threaten)] : []),
        ...(result.analysisTask?.stage === "pressure"
          ? [{ id: result.analysisTask.pressureUseId, workflow: "taskPressure" }]
          : []),
        ...(input.wheelFreeManeuver === true ? [{ id: "oneHandManeuver", workflow: "freeManeuver" }] : []),
        ...(input.littleDetails === true
          ? [
              { id: "littleDetails", workflow: "littleDetails" },
              { id: "littleDetailsRound", workflow: "littleDetailsRound" }
            ]
          : []),
        ...(input.breakthrough ? [{ id: "breakthrough", workflow: "breakthrough" }] : []),
        ...(input.allAccordingToPlan ? [{ id: "allAccordingToPlan", workflow: "attributeSubstitution" }] : []),
        ...(input.cunningPlan ? [{ id: "cunningPlan", workflow: "cunningPlan" }] : []),
        ...(input.allOrNothing === true ? [{ id: "allOrNothing", workflow: "allOrNothing" }] : [])
      ];
      if (
        [input.oneInAMillion, input.brightIdea, input.iKnowWhatDoing, input.tenSecondSolution].filter(Boolean).length >
        1
      )
        throw new Refusal(loc`Choose one pre-roll class ability for this check.`);
      if (input.iKnowWhatDoing) {
        difficultSkillBonusPlan(this.system, result, {
          dc: result.weaponFocusWork?.effectiveDC ?? input.difficultyClass
        });
        if (result.rollMode === "blindroll" && !game.user?.isGM)
          throw new Refusal(loc`The GC resolves this bonus for a secret or passive check.`);
      }
      if (input.brightIdea && key === "search" && (classFeatureLevels(this.system)?.fieldAnalyst ?? 0) >= 8)
        return refuse(loc`Eye for Detail already rolls Search twice. Clear Bright Idea to preserve its limited use.`);
      if (input.brightIdea && (result.method !== "roll" || !["int", "wis"].includes(result.ability)))
        return refuse(loc`Bright Idea requires a rolled Intelligence- or Wisdom-based skill check.`);
      if (input.brightIdea && result.rollMode === "blindroll" && !game.user?.isGM)
        return refuse(loc`Ask the GC to resolve Bright Idea for this secret or passive check.`);
      const brightSource = input.brightIdea ? this.resolveBrightIdeaSource(input.brightIdeaSource) : null;
      if (input.brightIdea && !brightSource) return null;
      // A check the GC asked for is rolled once for its agent, and a team check once for the team: asked again here,
      // after the dialog, since a teammate may have rolled while it was open.
      const answered = options.checkRequestRefusal?.();
      if (answered) return refuse(answered);
      let difficultGain = null;
      const perform = (
        requiredBonusPoolId = null,
        payment = null,
        { solutionCommitted = false, millionCommitted = false } = {}
      ) => {
        if (
          (solutionCommitted && input.tenSecondSolution !== true) ||
          (millionCommitted && input.oneInAMillion !== true)
        )
          throw new Refusal(loc`The paid class declaration changed before the skill roll.`);
        if (input.weaponWork === true && input.weaponWorkItemId && workTarget()?.type !== "weapon")
          throw new Refusal(loc`The target weapon/model is no longer available. Confirm the check again.`);
        const currentGear = input.gearItem ? this.items?.get?.(input.gearItem) : null;
        if (
          input.gearItem &&
          (!currentGear ||
            isResourceLock(currentGear) ||
            currentGear.system.reserve ||
            currentGear.system.destroyed ||
            currentGear.system.quantity === 0 ||
            possessionUnavailable(currentGear.system))
        )
          throw new Refusal(loc`The selected gear is no longer available.`);
        if (check?.id === "restraint-escape" && this.system.size !== restraintRollSize)
          throw new Refusal(loc`Size changed before this grapple check.`);
        if (
          check?.id === "restraint-escape" &&
          JSON.stringify(restraintSourceSnapshot(this)) !== JSON.stringify(restraintRollSource)
        )
          throw new Refusal(loc`The grapple sources changed before the roll.`);
        const fresh = plan(currentGear);
        let wheelUseProof = null;
        if (
          !fresh ||
          fresh.blocked ||
          fresh.actionDiceCost !== result.actionDiceCost ||
          fresh.actionDiceBenefits !== result.actionDiceBenefits
        )
          throw new Error(
            fresh?.blockedReason || loc`This check’s requirements changed. Review it before rolling again.`
          );
        if (input.brightIdea && key === "search" && (classFeatureLevels(this.system)?.fieldAnalyst ?? 0) >= 8)
          throw new Refusal(
            loc`Eye for Detail now covers this Search check; preserve Bright Idea and roll again without it.`
          );
        if (
          input.brightIdea &&
          (fresh.method !== "roll" ||
            !["int", "wis"].includes(fresh.ability) ||
            (fresh.rollMode === "blindroll" && !game.user?.isGM))
        )
          throw new Refusal(loc`Bright Idea no longer qualifies for this check.`);
        if (input.breakthrough)
          Object.assign(
            fresh,
            breakthroughPlan(this.system, this.items, CONFIG.SPYCRAFT, fresh, {
              sourceAbility: input.breakthroughAbility,
              modifier: input.modifier
            })
          );
        if (input.nest)
          Object.assign(
            fresh,
            nestPlan(this.system, CONFIG.SPYCRAFT, fresh, {
              skillKey: key,
              checkId: check.id,
              halfCoverConfirmed: input.nestHalfCoverConfirmed,
              sourceAbility: input.nestAbility,
              breakthrough: !!input.breakthrough
            })
          );
        if (input.iKnowWhatDoing) {
          difficultGain = difficultSkillBonusPlan(this.system, fresh, {
            dc: fresh.weaponFocusWork?.effectiveDC ?? input.difficultyClass
          });
          if (fresh.rollMode === "blindroll" && !game.user?.isGM)
            throw new Refusal(loc`The GC resolves this secret bonus.`);
        }
        const fullAudit = buildSkillRollAudit({
          source: options.source || (options.quick ? "quick" : "dialog"),
          skillKey: key,
          skillName: skill.name,
          check,
          plan: fresh,
          input,
          quick: Boolean(options.quick),
          quickAssumptions,
          requestedCheck: options.requestedCheck || "",
          requestedAbility: options.requestedAbility || ""
        });
        const checkDisplayName = fresh.improvised
          ? fresh.improvisedNote
            ? loc`Improvised: ${fresh.improvisedNote}`
            : loc`Improvised`
          : check.name;
        const abilityTag = fresh.customAbility
          ? loc`${fresh.ability.toUpperCase()} — custom`
          : fresh.ability.toUpperCase();
        return this.rollCheck(
          fresh.fixedDie ? `${fresh.fixedDie} + @total` : "1d20 + @total",
          { total: fresh.total },
          {
            maneuver: actorWorkflow("maneuverFacts", this, input, check).proof,
            planModifiers: fresh.planModifiers,
            breakdown: skillCheckBreakdown(this.system, key, fresh, input.modifier),
            rollAudit: sanitizePublicRollAudit(fullAudit, { actorType: this.type }),
            ruleOverrides: fresh.ruleOverrides,
            customAbility: fresh.customAbility,
            overrideRuleBlocks: input.overrideRuleBlocks === true,
            skillRollReplay: {
              skillKey: key,
              check: check.id,
              ability: fresh.ability,
              abilityOverride: Boolean(fresh.customAbility),
              focus: input.focus || "",
              focusAnswered: true,
              modifier: Number(input.modifier) || 0,
              method: fresh.method,
              secret: Boolean(input.secret || fresh.mode?.includes("Secret")),
              ...(input.customMode ? { customMode: input.customMode } : {}),
              ...(input.baseErrorOverride !== null && input.baseErrorOverride !== undefined
                ? { baseErrorOverride: input.baseErrorOverride }
                : {}),
              improvisedNote: fresh.improvisedNote || "",
              ...(input.overrideRuleBlocks === true ? { overrideRuleBlocks: true } : {})
            },
            flavor: `${esc(skill.name)} / ${esc(checkDisplayName)} (${esc(abilityTag)})<br><small>${esc(fresh.notes)}</small>`,
            ...(Object.hasOwn(input, "oldSchool") ? { oldSchool: input.oldSchool } : {}),
            featReminders: input.featReminders,
            // A leader's check remembers the synergy already in it: helpers' synergy does not stack with it.
            cooperative:
              input.cooperative?.role === "leader"
                ? { ...input.cooperative, priorSynergy: fresh.synergyBonus }
                : (input.cooperative ?? null),
            solutionCommitted,
            millionCommitted,
            tripCounterLease: input.tripCounterLease,
            ...Object.fromEntries(SKILL_PLAN_FIELDS.map(field => [field, fresh[field]])),
            ...(["blindroll", "gmroll", "selfroll"].includes(options.rollMode)
              ? { rollMode: options.rollMode }
              : ["blindroll", "gmroll", "selfroll"].includes(input.rollMode)
                ? { rollMode: input.rollMode }
                : {}),
            refreshPaidSkill: fresh.gamblingDice
              ? (paid, committed) => perform(requiredBonusPoolId, paid, committed)
              : undefined,
            validateSkillContext: hasGuardedFacts(fresh)
              ? () => {
                  if (fresh.wheelFeat?.free)
                    wheelUseProof = oneHandManeuverUseProof(this.system, fresh.wheelFeat, wheelUseProof);
                  const liveGear = input.gearItem ? this.items?.get?.(input.gearItem) : null,
                    now = plan(liveGear);
                  if (!now || now.blocked || guardedFacts(now) !== guardedFacts(fresh))
                    throw new Refusal(
                      loc`The declared skill modifiers or their feat sources changed before the check was posted.`
                    );
                }
              : undefined,
            restraintEscape: fresh.restraintEscape
              ? {
                  ...fresh.restraintEscape,
                  sourceSnapshot: restraintRollSource,
                  sourceScopeConfirmed:
                    restraintRollSource.sources.length === 1 || input.grappleAllSourcesConfirmed === true
                }
              : null,
            skillCheckAdjustment: fresh.checkAdjustment,
            preRollFunding: this.preRollPaymentReceipt(payment),
            bonusPoolId: input.bonusPoolId ?? "",
            hailMary: {
              untrained: input.hailMaryUntrained === true,
              uncap: input.hailMaryUncap === true,
              active: input.hailMaryActive === true,
              cost: fresh.actionDiceCost
            },
            checkMethod: fresh.method,
            takeFixedValidated: true,
            checkKind: "skill",
            // The listed time, kept only while nothing multiplies it: the card offers to mark that one action.
            actionTime: (fresh.timeMultiplier ?? 1) === 1 ? (fresh.listedTime ?? "") : "",
            // The turn this check was rolled in, when it is the roller's own: its card offers to mark the action spent.
            actionTurn: (combat =>
              combat?.started && combat.combatant?.actor?.uuid === this.uuid
                ? { combatId: combat.id, round: combat.round, combatantId: combat.combatant.id }
                : null)(this.participatingCombat),
            ability: fresh.ability,
            skillKey: key,
            checkId: check.id,
            ...(options.combatPersuasion ? { combatPersuasion: options.combatPersuasion } : {}),
            ...(options.checkRequestId ? { checkRequestId: options.checkRequestId } : {}),
            ...(options.drainedRecovery ? { drainedRecovery: options.drainedRecovery } : {}),
            ...(options.directedTeaching
              ? {
                  directedTeaching: options.directedTeaching,
                  directedTutorBonus: fresh.normalSkillBonus,
                  rollMode: "blindroll"
                }
              : {}),
            focus: input.focus || checkFocus(key, check),
            cleanAndPolished: cleanAndPolishedApplies(this.system, currentGear?.system),
            gearUuid: currentGear?.uuid ?? "",
            requiredBonusPoolId,
            oneInAMillion: !!input.oneInAMillion,
            tenSecondSolution: !!input.tenSecondSolution,
            ...(input.allOrNothing === true ? { allOrNothing: true, allOrNothingCommitted: true } : {}),
            standaloneCheckConfirmed: !!input.standaloneCheckConfirmed,
            inComplexTask:
              !!input.inComplexTask ||
              !!fresh.analysisTask ||
              (key === "analysis" && input.complexAnalysisTask === true),
            inDramaticConflict:
              input.inDramaticConflict === true ||
              input.seductionConflict === true ||
              !!input.manhuntRole ||
              !!input.chaseRole ||
              input.manhuntPrey === true,
            additionalCost: fresh.actionDiceCost,
            additionalBenefitCount: fresh.actionDiceBenefits,
            ...surchargeFundingInput(input),
            ...unrolledPaymentFundingInput(input),
            additionalUses,
            littleDetails: fresh.littleDetails
              ? { ...fresh.littleDetails, round: this.usagePeriods.round ?? "initial" }
              : null,
            chooseTwice: !!input.brightIdea,
            choiceSource: brightSource?.name,
            choiceResourceId: brightSource?.id,
            weaponUuid: currentGear?.type === "weapon" ? currentGear.uuid : "",
            weaponQualities: currentGear?.type === "weapon" ? currentGear.system.qualities : ""
          }
        );
      };
      if (input.iKnowWhatDoing)
        return this.useLimitedAbility(
          "iKnowWhatDoing",
          async (status, payment) => {
            const id = foundry.utils.randomID();
            if (this.system.bonusActionDice?.[id]) throw new Error(loc`This bonus-pool identifier already exists.`);
            let message;
            try {
              message = await perform(id, payment);
              const check = message.flags?.spycraft2,
                pool = checkBonusPool(this.system, difficultGain, {
                  id,
                  messageUuid: message.uuid ?? message.id,
                  skillKey: key,
                  ability: check.ability,
                  periods: this.usagePeriods
                });
              await this.update({ [`system.bonusActionDice.${id}`]: pool });
              return message;
            } catch (error) {
              if (message) {
                try {
                  await message.delete();
                } catch (cleanupError) {
                  ui.notifications.warn(
                    loc`The skill result may still exist after a bonus-grant failure. Its use and costs remain spent; ask the GC to review the check and bonus before retrying.`
                  );
                  return message;
                }
              }
              if (this.system.bonusActionDice?.[id])
                await this.update({ ...Object.fromEntries([deletionEntry(`system.bonusActionDice.${id}`)]) });
              throw error;
            }
          },
          {
            workflow: "difficultSkillBonus",
            additionalCost: result.actionDiceCost,
            additionalBenefitCount: result.actionDiceBenefits,
            ...surchargeFundingInput(input),
            ...unrolledPaymentFundingInput(input),
            additionalUses,
            bonusPoolId: input.bonusPoolId ?? ""
          }
        );
      if (input.oneInAMillion || input.tenSecondSolution) return perform();
      if (input.brightIdea)
        return this.useLimitedAbility(brightSource.id, (status, payment) => perform(null, payment), {
          workflow: "brightIdea",
          additionalCost: result.actionDiceCost,
          additionalBenefitCount: result.actionDiceBenefits,
          ...surchargeFundingInput(input),
          ...unrolledPaymentFundingInput(input),
          additionalUses,
          bonusPoolId: input.bonusPoolId ?? ""
        });
      if (additionalUses.length) {
        const [first, ...others] = additionalUses;
        return this.useLimitedAbility(first.id, (status, payment) => perform(null, payment), {
          workflow: first.workflow,
          additionalCost: result.actionDiceCost,
          additionalBenefitCount: result.actionDiceBenefits,
          ...surchargeFundingInput(input),
          ...unrolledPaymentFundingInput(input),
          additionalUses: others,
          bonusPoolId: input.bonusPoolId ?? ""
        });
      }
      return result.actionDiceCost
        ? this.spendActionDiceBenefit(result.actionDiceCost, payment => perform(null, payment), {
            benefitCount: result.actionDiceBenefits,
            bonusPoolId: input.bonusPoolId ?? "",
            ...surchargeFundingInput(input),
            ...unrolledPaymentFundingInput(input),
            purpose: loc`Hail Mary skill options`,
            benefit: "hailMary"
          })
        : perform();
    }

    async useFinalDeduction(options = {}) {
      if (!this.isOwner || !hasFinalDeduction(this.system))
        return refuse(loc`Final Deduction is not currently available.`);
      const epoch = String(this.usagePeriods.session ?? "initial"),
        study = finalDeductionStudy(this.flags?.spycraft2?.finalDeduction, epoch);
      let input = options;
      if (!Object.hasOwn(input, "expectedRound")) {
        input = await actorPrompt("skill-rolls.useFinalDeduction", this, { study, esc });
        if (!input) return null;
        input = { ...input, expectedEpoch: epoch, expectedRound: study?.rounds ?? 0 };
      }
      return queueResources([this], async () => {
        if (!this.isOwner) throw new Refusal(loc`You must own this actor.`);
        const currentEpoch = String(this.usagePeriods.session ?? "initial"),
          before = structuredClone(this.flags?.spycraft2?.finalDeduction),
          plan = finalDeductionPlan(this.system, before, currentEpoch, input),
          updates = {
            "flags.spycraft2.finalDeduction": {
              epoch: plan.epoch,
              target: plan.target,
              rounds: plan.rounds,
              stage: plan.stage
            }
          };
        const previousUse = structuredClone(this.system.resourceUses?.finalDeduction);
        const spec = this.system.limitedUses?.find(s => s.id === "finalDeduction" && s.workflow === "finalDeduction");
        if (!spec) throw new Refusal(loc`Final Deduction is no longer available.`);
        if (plan.starting) {
          const use = resourceUsePlan(
            spec,
            this.system.resourceUses,
            this.usagePeriods,
            this.system.actionDice?.value ?? 0
          );
          if (use.blocked) return refuseStep(use.reason);
          updates["system.resourceUses.finalDeduction"] = use.record;
        } else {
          const status = resourceStatus(spec, this.system.resourceUses, this.usagePeriods);
          if (status.counterReview || status.used !== 1)
            throw new Refusal(loc`The GC must review this study’s session use count.`);
        }
        await this.update(updates);
        try {
          return await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: loc`Final Deduction: ${esc(plan.target)}, study round ${plan.rounds}. The GC supplies: ${esc(plan.revelation)}.`,
            flags: {
              spycraft2: {
                actorUuid: this.uuid,
                checkKind: "informationRequest",
                actionDiceAllowed: false,
                finalDeduction: plan
              }
            }
          });
        } catch (error) {
          await this.update({
            ...(before
              ? { "flags.spycraft2.finalDeduction": before }
              : { ...Object.fromEntries([deletionEntry("flags.spycraft2.finalDeduction")]) }),
            ...(plan.starting
              ? previousUse === undefined
                ? { ...Object.fromEntries([deletionEntry("system.resourceUses.finalDeduction")]) }
                : { "system.resourceUses.finalDeduction": previousUse }
              : {})
          });
          throw error;
        }
      });
    }

    async useGlobalSearch(options = {}) {
      const source = globalSearchSource(this.system);
      if (!this.isOwner || !source) return refuse(loc`Global Search is not currently available.`);
      let input = options;
      if (!input.target) {
        input = await actorPrompt("skill-rolls.useGlobalSearch", this, { source });
        if (!input) return null;
      }
      globalSearchPlan(this.system, input);
      return this.useLimitedAbility(
        "globalSearch",
        () => {
          const plan = globalSearchPlan(this.system, input);
          return ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: loc`Global Search: ${foundry.utils.escapeHTML(plan.target)}; ${plan.requiredHours} hours completed. The GC supplies the city or 20-mile × 20-mile area containing this special character.`,
            flags: {
              spycraft2: {
                actorUuid: this.uuid,
                checkKind: "informationRequest",
                actionDiceAllowed: false,
                globalSearch: plan
              }
            }
          });
        },
        { workflow: "globalSearch" }
      );
    }

    async useLittleDetails(options = {}) {
      if (!this.isOwner || !littleDetailsSource(this.system))
        return refuse(loc`Little Details is not currently available.`);
      let input = options;
      if (!input.action) {
        input = await actorPrompt("skill-rolls.useLittleDetails", this);
        if (!input) return null;
      }
      if (!["smash", "disarm", "feint", "tire"].includes(input.action) || input.actionLegalConfirmed !== true)
        throw new Refusal(loc`Confirm one legal Little Details action and its normal requirements.`);
      if (input.action === "smash")
        return this.rollSkill("athletics", "str", { ...input, check: "smash", littleDetails: true });
      return this.useLimitedAbility(
        "littleDetails",
        () =>
          ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            content: loc`Little Details: ${foundry.utils.escapeHTML(input.action)} as a free action${input.target ? " targeting " + foundry.utils.escapeHTML(input.target) : ""}. Resolve the normal action at the table.`,
            flags: {
              spycraft2: {
                actorUuid: this.uuid,
                checkKind: "actionDeclaration",
                actionDiceAllowed: false,
                littleDetails: {
                  action: input.action,
                  target: String(input.target ?? ""),
                  round: this.system.resourceUses?.littleDetailsRound?.epoch ?? this.usagePeriods.round ?? "initial",
                  freeAction: true
                }
              }
            }
          }),
        { workflow: "littleDetails", additionalUses: [{ id: "littleDetailsRound", workflow: "littleDetailsRound" }] }
      );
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

    async rollKnowledge(options = {}) {
      let input = options;
      const memoryKey = actorWorkflow("choiceKey", "knowledge", this, "check");
      if (!input.skill && input.quick) {
        // Shift-click: the related skill and focus named last time, rolled straight away. Class abilities, taking
        // 10 or 20 and the modifier belong to one check each and are never carried into a quick roll.
        const saved = actorWorkflow("rememberedChoices", memoryKey) ?? {};
        if (saved.skill && this.system.skillTotals?.[saved.skill])
          input = { skill: saved.skill, ...(saved.focus ? { focus: saved.focus } : {}), method: "roll" };
        else
          ui.notifications.info(loc`No related skill is remembered for Knowledge yet: the dialog opens to choose one.`);
      }
      if (!input.skill) {
        input = await actorPrompt("skill-rolls.rollKnowledge", this, { esc, memoryKey });
        if (!input) return null;
        // Only the GC's related skill and its focus stand for the next Knowledge check.
        if (input.skill)
          actorWorkflow("rememberChoices", memoryKey, {
            skill: input.skill,
            ...(input.focus ? { focus: input.focus } : {})
          });
      }
      input = rollPipeline.read({ dialog: "knowledge", actor: this }, input);
      const result = resolveKnowledgeCheck(this.system, input);
      if (result.blocked) return refuse(result.blockedReason);
      if (input.breakthrough)
        breakthroughPlan(this.system, this.items, CONFIG.SPYCRAFT, result, {
          checkKind: "knowledge",
          sourceAbility: input.breakthroughAbility,
          modifier: input.modifier
        });
      const additionalUses = [
        ...(input.breakthrough ? [{ id: "breakthrough", workflow: "breakthrough" }] : []),
        ...(input.cunningPlan ? [{ id: "cunningPlan", workflow: "cunningPlan" }] : []),
        ...(input.allOrNothing === true ? [{ id: "allOrNothing", workflow: "allOrNothing" }] : [])
      ];
      if (input.brightIdea && input.tenSecondSolution)
        throw new Refusal(loc`Choose one pre-roll class ability for Knowledge.`);
      if (input.brightIdea && result.method !== "roll")
        throw new Refusal(loc`Bright Idea requires a rolled Knowledge check.`);
      if ((input.brightIdea || input.tenSecondSolution) && result.rollMode === "blindroll" && !game.user?.isGM)
        throw new Refusal(loc`The GC resolves class abilities for passive Knowledge checks.`);
      const brightSource = input.brightIdea ? this.resolveBrightIdeaSource(input.brightIdeaSource) : null;
      if (input.brightIdea && !brightSource) return null;
      const perform = () => {
        const fresh = resolveKnowledgeCheck(this.system, input);
        if (fresh.blocked) throw new Error(fresh.blockedReason);
        if (input.breakthrough)
          Object.assign(
            fresh,
            breakthroughPlan(this.system, this.items, CONFIG.SPYCRAFT, fresh, {
              checkKind: "knowledge",
              sourceAbility: input.breakthroughAbility,
              modifier: input.modifier
            })
          );
        if ((input.brightIdea || input.tenSecondSolution) && fresh.rollMode === "blindroll" && !game.user?.isGM)
          throw new Refusal(loc`The GC resolves this passive Knowledge ability.`);
        return this.rollCheck(
          fresh.fixedDie ? `${fresh.fixedDie} + @total` : "1d20 + @total",
          { total: fresh.total },
          {
            planModifiers: fresh.planModifiers,
            breakdown: knowledgeCheckBreakdown(this.system, fresh, input.modifier),
            featReminders: input.featReminders,
            photographicMemory: fresh.photographicMemory,
            cardSharkKnowledge: fresh.cardSharkKnowledge,
            campaignSkillChecks: fresh.campaignSkillChecks,
            validateSkillContext: () => {
              const now = resolveKnowledgeCheck(this.system, input);
              if (
                now.blocked ||
                JSON.stringify([now.cardSharkKnowledge, now.photographicMemory, now.campaignSkillChecks]) !==
                  JSON.stringify([fresh.cardSharkKnowledge, fresh.photographicMemory, fresh.campaignSkillChecks])
              )
                throw new Refusal(loc`The Knowledge scope, method or supporting feat source changed before posting.`);
            },
            flavor: `${loc`Knowledge${input.topic ? `: ${esc(input.topic)}` : ""}`}<br><small>${esc(fresh.notes)}</small>`,
            threat: fresh.threat,
            error: fresh.error,
            cap: fresh.cap,
            rollMode: fresh.rollMode,
            actionDiceAllowed: fresh.actionDiceAllowed,
            checkMethod: fresh.method,
            takeFixedValidated: true,
            checkKind: "knowledge",
            ...(Object.hasOwn(input, "oldSchool") ? { oldSchool: input.oldSchool } : {}),
            skillBonusCondition: fresh.skillBonusCondition,
            skillCheckAdjustment: fresh.checkAdjustment,
            underwaterContext: fresh.underwaterContext,
            skillKey: input.skill,
            focus: input.focus || "",
            ability: "int",
            cunningPlan: fresh.cunningPlan,
            breakthrough: fresh.breakthrough,
            additionalUses,
            chooseTwice: !!input.brightIdea,
            choiceSource: brightSource?.name,
            choiceResourceId: brightSource?.id,
            tenSecondSolution: !!input.tenSecondSolution,
            ...(input.allOrNothing === true ? { allOrNothing: true, allOrNothingCommitted: true } : {}),
            standaloneCheckConfirmed: !!input.standaloneCheckConfirmed,
            inComplexTask: !!input.inComplexTask,
            inDramaticConflict: !!input.inDramaticConflict
          }
        );
      };
      if (input.brightIdea)
        return this.useLimitedAbility(brightSource.id, () => perform(), { workflow: "brightIdea", additionalUses });
      if (additionalUses.length && !input.tenSecondSolution) {
        const [first, ...others] = additionalUses;
        return this.useLimitedAbility(first.id, () => perform(), { workflow: first.workflow, additionalUses: others });
      }
      return perform();
    }
  };
