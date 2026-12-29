import { characterName } from "../../rules/token-numbers.mjs";
import { TARGET_NAME_SLOT, isTargetGCHidden } from "../../rules/target-visibility.mjs";
import { messageModeOption, npcRollMode } from "../../rolls/message-mode.mjs";
import { currentDamageTrack, resolveDamageSave, damageSaveDC } from "../../rules/gc/npc-damage.mjs";
import { npcIsSpecial, spendProfile } from "../../rules/gc/npc-state.mjs";
import { campaignStressPolicy, campaignStressDamage } from "../../rules/campaign-combat.mjs";
import { sceneEpoch } from "./state.mjs";
import { raw, fieldsMarkup } from "../dialog-kit.mjs";
import { gcAsk, gcOptions as options, signed } from "./ui.mjs";
import { refuse, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import { esc } from "../../html.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { numberedName } from "../token-labels.mjs";
import { damageResistancePlan, subdualTypeSource } from "../../rules/resistances.mjs";
const ask = (title, content, ok, dialog = {}) => gcAsk(title, content, ok, { dialog });

/** The line under the damage field: the DC this injury's save will be rolled against, with its sum shown. */
export function damageSavePreview(accumulated, damage) {
  const hit = Math.trunc(Number(damage));
  if (!(hit >= 1)) return loc`Enter the damage to see the save's DC.`;
  const total = accumulated + hit;
  return loc`This save: DC ${damageSaveDC(total)} (10 + half of ${total}: ${accumulated} already taken this scene and ${hit} now).`;
}
/**
 * The damage a typed figure comes to after the campaign's stress multipliers and the NPC's prepared stress or
 * subdual resistance, as the save itself will count it. Typed cold, heat or electrical defenses are not previewed.
 */
export function damageAfterAdjustments(actor, { damage, kind = "lethal", campaignStressAdjusted = false } = {}) {
  let hit = Math.trunc(Number(damage));
  if (!(hit >= 1)) return null;
  try {
    if (kind === "stress" && campaignStressAdjusted !== true) {
      const campaign = campaignStressDamage(hit, campaignStressPolicy(actor.system.campaignEffects));
      if (campaign) hit = campaign.adjustedDamage;
    }
    if (["stress", "subdual"].includes(kind)) hit = damageResistancePlan(actor.system, kind, hit).net;
  } catch {
    return Math.trunc(Number(damage));
  }
  return hit;
}
/** The preview line for the dialog: the DC after adjustments, or that nothing is left to save against. */
export function adjustedSavePreview(actor, accumulated, input) {
  const entered = Math.trunc(Number(input?.damage)),
    hit = damageAfterAdjustments(actor, input);
  if (hit === null) return damageSavePreview(accumulated, null);
  if (hit < 1) return loc`No damage is left after campaign modifiers and resistance, so no save is rolled.`;
  const line = damageSavePreview(accumulated, hit);
  return hit === entered
    ? line
    : loc`${entered} damage counts as ${hit} after campaign modifiers and resistance. ${line}`;
}
const toughGrades = actor => spendProfile(actor).tough;
export function damageSaveState(actor) {
  const system = actor.system,
    track = currentDamageTrack(system.damageTrack, sceneEpoch());
  const bonus =
    (Number.isFinite(system.damageSave) ? system.damageSave : 0) +
    (system.damageSaveAdjust ?? 0) +
    (system.featEffects?.damageSaveHealth?.applied ?? 0);
  return {
    track,
    bonus,
    tough: toughGrades(actor),
    nextDC: damageSaveDC(track.accumulated),
    applies: !npcIsSpecial(actor)
  };
}

/** Roll a standard NPC's Damage save for one injury and record the result. */
export async function askNpcDamageSaveInput(actor) {
  const state = damageSaveState(actor);
  return await ask(
    loc`${characterName(actor)}: Damage save`,
    fieldsMarkup([
      raw(`
      `),
      {
        note: loc`DC 10 + half this scene's damage (now ${state.track.accumulated}). Save bonus ${signed(state.bonus)}${state.tough ? loc`; tough ${state.tough} (ignored so far: ${state.track.ignored})` : ""}. Enter damage after DR: unlike a card's Apply damage, this doesn't subtract it. Resistances apply.`
      },
      raw(`
      `),
      { number: "damage", label: loc`Damage suffered`, min: 1, required: true },
      raw(`
      <p class="hint" data-save-preview role="status">`),
      raw(esc(damageSavePreview(state.track.accumulated, null))),
      raw(`</p>
      `),
      {
        select: "kind",
        label: loc`Type`,
        optionsHtml: raw(
          options(
            [
              ["lethal", loc`Lethal`],
              ["subdual", loc`Subdual`],
              ["stress", loc`Stress`]
            ],
            "lethal"
          )
        )
      },
      raw(`
      `),
      raw(
        campaignStressPolicy(actor.system.campaignEffects)
          ? `<label><input type="checkbox" name="campaignStressAdjusted" /> ${loc`Entered stress already includes campaign multipliers (leave unchecked for raw stress)`}</label>`
          : ""
      ),
      { check: "blast", label: loc`The damage has a blast increment (+1 failed save per 10 the save misses by)` },
      raw(`
      `),
      {
        number: "criticalDice",
        label: loc`Action dice spent to activate a critical hit (each is an automatic failed save)`,
        min: 0,
        value: 0
      },
      raw(`
      `),
      raw(`<label>${loc`Save bonus`} <input type="number" name="bonus" value="${state.bonus}" /></label>`)
    ]),
    loc`Roll Damage save`,
    {
      // The DC is shown before the roll and follows the damage typed.
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          field = root?.querySelector?.('[name="damage"]'),
          line = root?.querySelector?.("[data-save-preview]");
        if (!field || !line) return;
        const kind = root.querySelector('[name="kind"]'),
          adjusted = root.querySelector('[name="campaignStressAdjusted"]');
        const show = () => {
          line.textContent = adjustedSavePreview(actor, state.track.accumulated, {
            damage: field.value,
            kind: kind?.value ?? "lethal",
            campaignStressAdjusted: adjusted?.checked === true
          });
        };
        field.addEventListener("input", show);
        kind?.addEventListener("change", show);
        adjusted?.addEventListener("change", show);
      }
    }
  );
}

export async function npcDamageSave(actor, input = null) {
  if (!globalThis.game?.user?.isGM) return refuse(loc`The GC rolls a standard NPC Damage save.`);
  if (!actor.isOwner) return null;
  if (npcIsSpecial(actor))
    return refuse(
      loc`Special NPCs lose vitality and wounds like player characters; Damage saves are for standard NPCs and animals (p.452).`
    );
  const state = damageSaveState(actor);
  if (state.track.state !== "active")
    return refuse(
      loc`${characterName(actor)} is already ${state.track.state}. Reset the Damage save track to bring the NPC back.`
    );
  if (!input) {
    input = await askNpcDamageSaveInput(actor);
    if (!input) return null;
  }
  input = { ...input, kind: input.kind ?? "lethal" };
  const damage = Number(input.damage),
    saveBonus = Number(input.bonus ?? state.bonus),
    criticalDice = Number(input.criticalDice ?? 0);
  if (
    !Number.isSafeInteger(damage) ||
    damage < 1 ||
    !["lethal", "subdual", "stress"].includes(input.kind) ||
    !Number.isSafeInteger(saveBonus) ||
    !Number.isSafeInteger(criticalDice) ||
    criticalDice < 0 ||
    (input.blast !== undefined && typeof input.blast !== "boolean") ||
    (input.campaignStressAdjusted !== undefined && typeof input.campaignStressAdjusted !== "boolean")
  )
    return refuse(
      loc`Enter positive whole damage, a whole save bonus and nonnegative whole critical size before rolling.`
    );
  // The card's large number is the save's total, the one compared with the DC; the die is in the formula beside it.
  const stressPolicy = campaignStressPolicy(actor.system.campaignEffects);
  const campaignDamage =
    input.kind === "stress" && input.campaignStressAdjusted !== true
      ? campaignStressDamage(Number(input.damage), stressPolicy)
      : null;
  if (campaignDamage) input = { ...input, damage: campaignDamage.adjustedDamage };
  const typedSource = subdualTypeSource(actor.system, input.typedDamageType);
  if (typedSource && input.kind !== "subdual")
    return refuse(loc`Cold, heat and electrical defenses require subdual damage.`);
  let resistance = null,
    typedResistance = null;
  if (["stress", "subdual"].includes(input.kind)) {
    resistance = damageResistancePlan(actor.system, input.kind, Number(input.damage));
    typedResistance = typedSource
      ? damageResistancePlan(actor.system, input.typedDamageType, resistance.net, typedSource)
      : null;
    input = { ...input, damage: typedResistance?.net ?? resistance.net };
    if (!input.damage) {
      const targetHidden = isTargetGCHidden(actor);
      const noteText = who =>
        loc`${who}: no ${input.kind} damage remains after campaign modifiers and resistance; no Damage save is needed.`;
      const line = noteText(targetHidden ? loc`the target` : esc(characterName(actor)));
      await ChatMessage.create({
        speaker: targetHidden ? { alias: loc`Damage save` } : ChatMessage.getSpeaker({ actor }),
        ...(targetHidden ? { whisper: (ChatMessage.getWhisperRecipients?.("GM") ?? []).map(u => u?.id ?? u) } : {}),
        content: `<div class="spycraft2 chat-note"><p>${line}</p></div>`,
        flags: {
          spycraft2: {
            actorUuid: actor.uuid,
            checkKind: "note",
            ...(targetHidden
              ? {
                  targetNameHidden: true,
                  damageReport: [line],
                  reportTemplates: [noteText(TARGET_NAME_SLOT)]
                }
              : {}),
            npcDamagePrevented: { resistance, ...(typedResistance ? { typedResistance } : {}) }
          }
        }
      });
      return {
        damage: 0,
        prevented: true,
        state: state.track.state,
        track: state.track,
        resistance,
        ...(typedResistance ? { typedResistance } : {})
      };
    }
  }
  const roll = await new Roll(`1d20 ${saveBonus < 0 ? "-" : "+"} ${Math.abs(saveBonus)}`).evaluate(),
    natural = roll.dice?.[0]?.total ?? roll.total - saveBonus;
  if (
    input.kind === "stress" &&
    input.campaignStressAdjusted !== true &&
    JSON.stringify(campaignStressPolicy(actor.system.campaignEffects)) !== JSON.stringify(stressPolicy)
  )
    throw new Refusal(loc`The campaign stress modifiers changed during the Damage save. Review this damage again.`);
  let result;
  try {
    result = resolveDamageSave(state.track, {
      damage: Number(input.damage),
      kind: input.kind,
      bonus: saveBonus,
      roll: natural,
      blast: !!input.blast,
      criticalDice: Number(input.criticalDice) || 0,
      tough: state.tough
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  await actor.update({ "system.damageTrack": result.track });
  const outcome =
    result.state === "dead"
      ? loc`fails and dies`
      : result.state === "unconscious"
        ? loc`fails and falls unconscious`
        : result.failures
          ? loc`fails ${result.failures} ${countNoun(result.failures, loc`save`, loc`saves`)}, all ignored by tough`
          : loc`succeeds: no mechanical effect, the damage lingers`;
  // A critical hit's effect fails saves whatever the roll: the card says so, or a high total reads as a mistake.
  const forced = Number(input.criticalDice) || 0,
    critical =
      forced > 0 && result.total >= result.dc
        ? ` ${loc`The critical hit made ${forced} ${countNoun(forced, loc`save`, loc`saves`)} fail automatically.`}`
        : "";
  const targetHidden = isTargetGCHidden(actor);
  const rollMode = targetHidden ? "gmroll" : npcRollMode(actor, "save", input.rollMode);
  const messageOptions = messageModeOption(rollMode);
  const flavorPrefix = `${loc`Damage save DC ${result.dc} (${input.damage} ${esc(input.kind)}; ${result.track.accumulated || state.track.accumulated + Number(input.damage)} accumulated): ${signed(result.bonus)} →`} <b>${result.total}</b>. `;
  const flavorSuffix = ` ${outcome}.${critical}`;
  const saveCard = await roll.toMessage(
    {
      speaker: targetHidden ? { alias: loc`Damage save` } : ChatMessage.getSpeaker({ actor }),
      flags: {
        spycraft2: {
          actorUuid: actor.uuid,
          ...(targetHidden
            ? { targetNameHidden: true, flavorTemplate: `${flavorPrefix}${TARGET_NAME_SLOT}${flavorSuffix}` }
            : {}),
          npcDamageSave: {
            kind: input.kind,
            damage: Number(input.damage),
            campaignStress: campaignDamage,
            campaignStressAdjusted: input.campaignStressAdjusted === true,
            ...(resistance ? { resistance } : {}),
            ...(typedResistance ? { typedResistance } : {})
          }
        }
      },
      flavor: `${flavorPrefix}${targetHidden ? loc`the target` : esc(numberedName(actor.name, actor))}${flavorSuffix}`
    },
    ...(Object.keys(messageOptions).length ? [messageOptions] : [])
  );
  if (result.state !== "active") {
    try {
      await actor.toggleStatusEffect(result.state === "dead" ? "dead" : "unconscious", {
        active: true,
        overlay: result.state === "dead"
      });
    } catch (error) {
      console.warn(loc`Field Agent's Handbook | status not applied`, error);
    }
    for (const combat of game.combats ?? [])
      for (const combatant of combat.combatants)
        if (combatant.actor === actor && !combatant.defeated)
          await combatant.update({ defeated: true, "flags.spycraft2.defeatedByDamageSave": true });
  }
  return {
    ...result,
    ...(saveCard?.id ? { saveMessageId: saveCard.id } : {}),
    damage: Number(input.damage),
    ...(resistance ? { resistance } : {}),
    ...(typedResistance ? { typedResistance } : {})
  };
}
