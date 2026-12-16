/**
 * What the mission record keeps from before the switch-over (#491): the antagonist rows a fight, Add NPC and a
 * promotion spend read and write (named writes, missions/today-writes-core.mjs), and the dialogs Start and Wrap-up
 * still call: the session's starting-dice adjustments, Record infraction and the standing award (pp.423–440). The old
 * console's mission dialogs went with it; the record is edited in the console's views.
 */
import { characterName } from "../../rules/token-numbers.mjs";
import { honorExposureMultiplier } from "../../rules/campaign-rules.mjs";
import { esc } from "../../html.mjs";
import { refuse, decline, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import {
  threatBonusActionDice,
  missionStanding,
  exposurePenalty,
  sessionDiceApplied
} from "../../rules/gc/mission.mjs";
import { adjustedStartingDice } from "../../rules/gc/campaign.mjs";
import { campaignStandingCurrency } from "../../rules/campaign-affiliation.mjs";
import { GC_DATA } from "../../rules/gc-tables.mjs";
import {
  requireGC,
  getMission,
  updateMission,
  teamActors,
  teamLevels,
  currentCampaignEffects,
  missionEpoch
} from "./state.mjs";
import { loc } from "../../i18n.mjs";
import { withUndo } from "../undo.mjs";
import { todayWrite } from "./missions/today-writes.mjs";
import { formDialog, raw } from "../dialog-kit.mjs";
import { gcAsk, gcOptions as options, gcSay, signed } from "./ui.mjs";

const T = GC_DATA.tables;
const ask = (title, content, ok, validate = null, render = null) =>
  gcAsk(title, content, ok, { validate, ...(render ? { dialog: { render } } : {}) });
const say = (content, whisper = true) => gcSay(content, { whisper });
const money = value => `$${Math.abs(value).toLocaleString("en-US")}`;

/** Mark a promoted NPC's antagonist row so its XP is worked out per scene; returns the line for the spend card. */
export async function markAntagonistPromoted(actor) {
  requireGC();
  // A GC promotes an NPC that is in play, so it has been faced and its reward counts (pp.398, 452). The row is
  // added first when the mission does not list the NPC yet.
  await todayWrite("promoteAntagonist", { row: antagonistRow(actor), actor: actorKeys(actor) });
  return loc`${characterName(actor)} is special until the mission ends; its XP counts 300 for each scene it appears in. Its story scenes are set on its antagonist row in Prep.`;
}

/** The name an NPC goes by on the map: its token's for a placed copy, else the actor's. */
export const placedName = actor => actor?.token?.name || actor?.name || "";

/** The key an NPC's type is listed under: an unlinked token's base actor, so its copies count once (p.398). */
const typeKeyOf = actor => (actor.isToken ? (actor.token?.baseActor?.uuid ?? actor.uuid) : actor.uuid);
/** Whether an antagonist row is this NPC's: by its type, or by the actor or token recorded. */
// A world copy imported from a compendium matches a row recorded from that compendium entry, and the other way round.
const sourceOf = actor => actor?._stats?.compendiumSource ?? actor?.baseActor?._stats?.compendiumSource ?? null;
const rowOf = actor => entry => {
  const source = sourceOf(actor);
  return (
    entry.typeKey === actor.uuid ||
    entry.uuid === actor.uuid ||
    entry.typeKey === typeKeyOf(actor) ||
    (!!source && (entry.typeKey === source || entry.uuid === source))
  );
};

/** What an NPC's antagonist row is matched by, sent to the lead GC with a write (today-writes-core.mjs `rowFor`). */
export const actorKeys = actor => ({ uuid: actor.uuid, typeKey: typeKeyOf(actor), source: sourceOf(actor) });

/** This NPC's antagonist row on the mission's XP record, or null. */
export const antagonistRowFor = actor => (actor ? (getMission().antagonists.find(rowOf(actor)) ?? null) : null);

/** Whether the mission's XP record already lists this NPC's type. */
export const antagonistRecorded = actor => !!actor && getMission().antagonists.some(rowOf(actor));

/**
 * Mark the listed antagonists among these actors as faced: an NPC that is in a running fight has been met. Only an
 * active mission is touched, and only rows that are not marked yet. Returns how many rows changed.
 */
export async function markAntagonistsFaced(actors) {
  // A token's own uuid and its base actor's both count, so rows keyed either way are found.
  const uuids = new Set(
    [...(actors ?? [])]
      .filter(Boolean)
      .flatMap(actor => [actor.uuid, typeKeyOf(actor), sourceOf(actor)])
      .filter(Boolean)
  );
  const open = entry => !entry.encountered && (uuids.has(entry.typeKey) || uuids.has(entry.uuid));
  const mission = getMission();
  if (!game.user?.isGM || !mission.active || !uuids.size || !mission.antagonists.some(open)) return 0;
  // Counted where it is written, against the mission as it is then.
  const count = await todayWrite("markAntagonistsFaced", {
    actors: [...(actors ?? [])].filter(Boolean).map(actorKeys)
  });
  return Number(count) || 0;
}

/** Add an NPC actor to the mission's XP record without a dialog; a type already listed is left alone. */
export async function recordAntagonist(actor, { encountered = false } = {}) {
  requireGC();
  if (!actor || antagonistRecorded(actor)) return null;
  const made = antagonistRow(actor, { encountered }),
    row = await todayWrite("recordAntagonist", { row: made, actor: actorKeys(actor) });
  if (row) return row;
  // No row back: either the type was listed meanwhile by someone else (null, as when it was listed before, so this
  // caller's Undo never takes away another's row), or a repair finished this write (the row is this one's).
  const now = antagonistRowFor(actor);
  return now?.id === made.id ? now : null;
}

/** A new antagonist row for an NPC, as Add NPC and a fight record it. */
function antagonistRow(actor, { encountered = false } = {}) {
  return {
    id: foundry.utils.randomID(),
    uuid: actor.uuid,
    typeKey: typeKeyOf(actor),
    name: actor.name,
    actorName: placedName(actor),
    xp: Number.isFinite(actor.system.npcBuild?.xp) ? actor.system.npcBuild.xp : 0,
    type: ["special", "villain"].includes(actor.system.npcType) ? "special" : "standard",
    full: false,
    scenes: 1,
    encountered
  };
}

/** Exposure (p.435): an infraction immediately reduces the character's Reputation or Net Worth. */
export async function recordInfraction() {
  requireGC();
  const mission = getMission(),
    team = teamActors(mission);
  const active = mission.exposure.map(entry => T.exposure.find(row => row.id === entry.id)).filter(Boolean);
  const pool = active.length ? active : T.exposure;
  const rows = pool.flatMap(objective =>
    objective.infractions.map((infraction, i) => [
      `${objective.id}|${i}`,
      `${objective.objective}: ${infraction.name}`.slice(0, 120),
      // Net Worth as it will be charged: scaled by Table 7.4 under Historical.
      `${infraction.reputation} / −${money(-exposurePenalty(infraction).netWorth)}`
    ])
  );
  const { effects } = currentCampaignEffects(),
    rules = effects.gearRules,
    honorMultiplier = honorExposureMultiplier(effects);
  const input = await ask(
    loc`Record an exposure infraction`,
    `
    ${active.length ? `<p>${loc`Choose the character and infraction to charge (Table 7.7).`}</p>` : `<p class="bad">${loc`No exposure objective is scripted into this mission; showing every row of Table 7.7.`}</p>`}
    <label>${loc`Character`} <select name="actor">${options(team.map(actor => [actor.id, actor.name]))}</select></label>
    <label>${loc`Infraction`} <select name="infraction">${options(rows)}</select></label>
    <label>${loc`Paid in`} <select name="currency">${options(
      rules
        ? [["automatic", loc`Campaign affiliation`, loc`Use the character's campaign affiliation.`]]
        : [
            ["reputation", loc`Reputation`, loc`Faction standing.`],
            ["netWorth", loc`Net Worth`, loc`Freelance standing.`]
          ],
      rules ? "automatic" : "reputation"
    )}</select></label>
    <label><input type="checkbox" name="preventing" /> ${loc`Committed to prevent an equal or worse infraction (half, rounded up)`}</label>
    <label><input type="checkbox" name="honor" /> ${honorMultiplier === 1 ? loc`Honor-code violation (no campaign quality changes it)` : honorMultiplier > 1 ? loc`Honor-code violation: doubled under the Virtuous campaign quality` : loc`Honor-code violation: halved, rounded down, under the Corrupt campaign quality`}</label>`,
    loc`Record infraction`,
    values => (!values.actor || !values.infraction ? loc`Choose a character and an infraction.` : "")
  );
  if (!input) return null;
  const actor = game.actors.get(input.actor),
    [objectiveId, index] = String(input.infraction).split("|");
  const infraction = T.exposure.find(row => row.id === objectiveId)?.infractions[Number(index)];
  if (!actor || !infraction) return refuse(loc`Choose a character and an infraction.`);
  let currency;
  try {
    const policy = currentCampaignEffects();
    if (policy.conflicts.some(c => c.key === "gearRules"))
      throw new Refusal(loc`Resolve the campaign's conflicting affiliation rules first.`);
    currency = campaignStandingCurrency(actor.system, policy.effects, input.currency);
  } catch (error) {
    return refuseOrThrow(error);
  }
  input.currency = currency;
  const penalty = exposurePenalty(infraction, {
    preventing: !!input.preventing,
    honorMultiplier: input.honor ? honorMultiplier : 1
  })[currency];
  const path = `system.${input.currency}`,
    before = actor.system[input.currency] ?? 0,
    row = {
      id: foundry.utils.randomID(),
      actor: actor.id,
      name: infraction.name,
      currency: input.currency,
      penalty,
      at: Date.now()
    };
  // The loss and its row go on one Undo note, so a mistaken infraction can be taken back whole.
  await withUndo(
    [actor],
    loc`Exposure: ${characterName(actor)}, ${infraction.name}`,
    async () => {
      await actor.update({ [path]: before + penalty });
      await updateMission(m => ({ infractions: [...(m.infractions ?? []), row] }));
    },
    () => ({ addedInfractions: { period: missionEpoch(), ids: [row.id] } })
  );
  const after = before + penalty,
    burned = after < 0;
  await say(
    `<b>${loc`Exposure:`}</b> ${esc(actor.name)} — ${esc(infraction.name)}. ${input.currency === "reputation" ? `${loc`Reputation ${before} →`} <b>${after}</b>` : `${loc`Net Worth ${money(before)} →`} <b>${after < 0 ? "−" : ""}${money(after)}</b>`}.${burned ? ` <b>${loc`Negative standing: see p.439 for the consequences.`}</b>` : ""}`
  );
  return penalty;
}

/**
 * Per-session starting dice changes the base sheet does not know about: the Threat Level bonus (p.61) and campaign
 * qualities. Each agent remembers what this session has already given, so running it again gives only the difference:
 * a mission started after the session began still brings its Threat Level bonus, once.
 */
export async function applySessionDiceAdjustments({ quiet = false } = {}) {
  requireGC();
  const mission = getMission(),
    { effects } = currentCampaignEffects(),
    levels = teamLevels(mission);
  const session = String(game.settings.get("spycraft2", "usagePeriods")?.session ?? "initial");
  const bonus = mission.active && mission.threatLevel ? threatBonusActionDice(mission.threatLevel, levels) : 0,
    delta = bonus + (effects.startingActionDice ?? 0);
  const applied = actor => sessionDiceApplied(actor.flags?.spycraft2?.sessionDiceAdjusted, session);
  const team = teamActors(mission);
  if (!delta && !team.some(actor => applied(actor)?.change)) {
    if (quiet) return 0;
    return decline(loc`No Threat Level or campaign-quality change to starting action dice applies.`);
  }
  // The dice and each agent's adjusted mark are on one Undo note, so a wrong adjustment can be taken back and run
  // again.
  const lines = await withUndo(team, loc`Starting action dice adjusted`, () =>
    adjustTeamDice(team, { session, effects, bonus, delta, applied })
  );
  if (quiet && !lines.some(line => line.includes("→"))) return delta;
  await say(
    `<b>${loc`Starting action dice adjusted`}</b> ${loc`(Threat Level bonus ${signed(bonus)}; campaign qualities ${signed(effects.startingActionDice ?? 0)}).`}<br>${lines.join("<br>")}`
  );
  return delta;
}

async function adjustTeamDice(team, { session, effects, bonus, delta, applied }) {
  const lines = [];
  for (const actor of team) {
    // An agent whose dice convert as they are gained (Fortune Favors the Bold at d12: two d6 for each) gains or
    // loses the converted number.
    const per = actor.system.actionDice?.gainMultiplier ?? 1,
      starting = actor.system.actionDice?.max ?? 0,
      target = per === 1 ? adjustedStartingDice(starting, effects, bonus) : Math.max(0, starting + delta * per),
      change = target - starting,
      before = applied(actor);
    if (before && (before.change === null || before.change === change)) {
      lines.push(loc`${esc(characterName(actor))}: already adjusted this session`);
      continue;
    }
    const flag = actor.flags?.spycraft2?.sessionDiceAdjusted,
      earlier = before?.change ?? 0,
      really = before && Number.isSafeInteger(flag?.applied) ? flag.applied : earlier;
    // Dice that could not be taken at 0 are not handed back when the change is later undone.
    const wanted = change - earlier,
      step = wanted > 0 ? Math.max(0, wanted - Math.max(0, really - earlier)) : wanted;
    const current = actor.system.actionDice?.value ?? 0,
      value = Math.max(0, current + step);
    // The dice and the record of them are written together, one agent at a time, so a failure leaves the others
    // to be adjusted on the next run.
    try {
      await actor.update({
        "system.actionDice.value": value,
        "flags.spycraft2.sessionDiceAdjusted": { session, change, applied: really + (value - current) }
      });
      lines.push(`${esc(actor.name)}: ${signed(step)} → ${value}`);
    } catch (error) {
      lines.push(loc`${esc(characterName(actor))}: not adjusted (${esc(error.message)}). Run the adjustment again.`);
    }
  }
  return lines;
}

/**
 * Pay the Table 7.10 standing reward to the team. The mission remembers who was paid, so a second press, or a retry
 * after an interruption, pays only those still unpaid unless the GC asks for a correction.
 */
let payingStanding = false;
export async function awardStanding() {
  requireGC();
  const mission = getMission(),
    standing = missionStanding(mission),
    { effects } = currentCampaignEffects(),
    team = teamActors(mission),
    paid = mission.standingPaid ?? {};
  const label = entry =>
    entry.currency === "reputation" ? `Reputation ${signed(entry.amount)}` : `Net Worth +${money(entry.amount)}`;
  const rows = team
    .map(actor =>
      paid[actor.id]
        ? `<li>${loc`${esc(characterName(actor))}: already paid ${label(paid[actor.id])}`}</li>`
        : `<li>${loc`${esc(characterName(actor))}: not paid yet`}</li>`
    )
    .join("");
  const anyPaid = team.some(actor => paid[actor.id]),
    allPaid = team.length > 0 && team.every(actor => paid[actor.id]);
  const input = await formDialog({
    title: loc`Award Reputation or Net Worth`,
    ok: allPaid ? loc`Pay standing` : loc`Pay the unpaid`,
    fields: [
      raw(`
    <p>${loc`Earned for finishing the mission, success or not; failed critical objectives are exposure infractions. A Profession/Accomplishment check may raise it (T7.10).`}</p>
    <ul>${rows || `<li>${loc`No agents are on the team.`}</li>`}</ul>
    <label>${loc`Paid in`} <select name="currency">${options(
      effects.gearRules
        ? [["automatic", loc`Campaign affiliation`, loc`Use each character's campaign affiliation.`]]
        : [
            ["reputation", loc`Reputation`, loc`Award ${signed(standing.reputation)} Reputation.`],
            ["netWorth", loc`Net Worth`, loc`Award +${money(standing.netWorth)} Net Worth.`]
          ],
      effects.gearRules ? "automatic" : "reputation"
    )}</select></label>
    ${anyPaid ? `<label><input type="checkbox" name="again" /> ${loc`Correction: pay everyone the full reward again, including those already paid`}</label>` : ""}`)
    ],
    // Read again on submit: another GC may have paid while this dialog was open.
    validate: values => {
      const now = getMission().standingPaid ?? {};
      // The dialog has the correction box only if someone was paid when it opened.
      return !values.again && team.length && team.every(actor => now[actor.id])
        ? anyPaid
          ? loc`Everyone on the team has been paid. Tick the correction box to pay again.`
          : loc`Everyone on the team was paid while this was open. Cancel, then open Award standing again to correct it.`
        : "";
    }
  });
  if (!input) return null;
  // The record is read again: another dialog, or another GC, may have paid while this one was open.
  const paidNow = () => getMission().standingPaid ?? {};
  const due = team.filter(actor => input.again || !paidNow()[actor.id]);
  if (!due.length) return decline(loc`Everyone on the team has been paid. Tick the correction box to pay again.`);
  const plans = new Map();
  try {
    const policy = currentCampaignEffects();
    if (policy.conflicts.some(c => c.key === "gearRules"))
      throw new Refusal(loc`Resolve the campaign's conflicting affiliation rules first.`);
    for (const actor of due) {
      const currency = campaignStandingCurrency(actor.system, policy.effects, input.currency);
      plans.set(actor.id, { currency, amount: standing[currency] });
    }
  } catch (error) {
    return refuseOrThrow(error);
  }
  if (payingStanding) return decline(loc`A standing payout is already running.`);
  payingStanding = true;
  const done = [],
    paidBefore = {};
  try {
    await withUndo(
      due,
      loc`Mission standing paid`,
      async () => {
        for (const actor of due) {
          if (!input.again && paidNow()[actor.id]) continue;
          const reward = plans.get(actor.id);
          paidBefore[actor.id] = paidNow()[actor.id] ?? null;
          // Recorded before the agent is paid, so an interrupted payout can never pay the same agent twice.
          await updateMission(m => ({
            standingPaid: { ...(m.standingPaid ?? {}), [actor.id]: reward }
          }));
          await actor.update({ [`system.${reward.currency}`]: (actor.system[reward.currency] ?? 0) + reward.amount });
          done.push(actor);
        }
      },
      () => ({ standingPaid: { period: missionEpoch(), marks: paidBefore } })
    );
  } finally {
    payingStanding = false;
  }
  if (!done.length) return decline(loc`Everyone on the team has been paid. Tick the correction box to pay again.`);
  if (input.currency === "automatic" || [...plans.values()].some(reward => reward.currency !== input.currency)) {
    await say(
      loc`Mission standing awarded by affiliation: ${esc(
        done
          .map(actor => {
            return `${characterName(actor)}: ${label(plans.get(actor.id))}`;
          })
          .join(", ")
      )}.`,
      false
    );
    return Object.fromEntries(plans);
  }
  await say(
    loc`Mission standing awarded: ${esc(done.map(actor => `${characterName(actor)} (${label(plans.get(actor.id))})`).join(", "))}.`,
    false
  );
  return standing[input.currency];
}
