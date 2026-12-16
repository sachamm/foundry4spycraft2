import { characterName } from "../../rules/token-numbers.mjs";
/** Mission record dialogs (pp.423–440): Threat Level, Caliber, objectives, complications, antagonists, exposure and rewards. */
import { honorExposureMultiplier } from "../../rules/campaign-rules.mjs";
import { esc } from "../../html.mjs";
import { crossroadsXPContext } from "./mission-defaults.mjs";
import { crossroadsMissionXPPolicy } from "../../rules/crossroads-xp.mjs";
import { settleFavoredGearSession } from "../favored-gear-session.mjs";
import { refuse, decline, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import {
  threatLevel,
  threatBonusActionDice,
  missionStanding,
  characterMissionXP,
  exposurePenalty,
  defaultMission,
  missionPlan,
  sessionDiceApplied,
  antagonistPreview
} from "../../rules/gc/mission.mjs";
import { qualityAddition, qualityClash, adjustedStartingDice } from "../../rules/gc/campaign.mjs";
import { advanceInjuryHealing } from "../critical-injuries.mjs";
import { campaignStandingCurrency } from "../../rules/campaign-affiliation.mjs";
import { resolveDevice, SECURITY_DEVICES } from "../../rules/gc/security.mjs";
import { GC_DATA } from "../../rules/gc-tables.mjs";
import { gearRestrictionNames } from "../../rules/gear-restrictions.mjs";
import {
  requireGC,
  getMission,
  getMissionDrafts,
  setMissionDrafts,
  setMission,
  updateMission,
  teamActors,
  teamLevels,
  fixThreatLevel,
  missionXP,
  qualitiesInForce,
  currentCampaignEffects,
  getCampaign,
  setCampaign,
  missionEpoch
} from "./state.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { withUndo, postUndo } from "../undo.mjs";
import { todayWrite } from "./missions/today-writes.mjs";
import { standingStatus, liquidationCheck } from "../../rules/standing.mjs";
import { startUsagePeriod } from "../../services/periods.mjs";
import { gcDiceStatus, initializeGCDice, playerAttendanceHint } from "../../services/gc-dice.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { damageSaveState, npcIsSpecial } from "./npc-play.mjs";
import { formDialog, raw } from "../dialog-kit.mjs";
import { gcAsk, gcOptions as options, gmRecipients as gm, gcSay, signed } from "./ui.mjs";
import { missionSettlementDefaults } from "./mission-defaults.mjs";
import { qualityHandling } from "./console-view.mjs";

const T = GC_DATA.tables;
const ask = (title, content, ok, validate = null, render = null) =>
  gcAsk(title, content, ok, { validate, ...(render ? { dialog: { render } } : {}) });
const say = (content, whisper = true) => gcSay(content, { whisper });
const money = value => `$${Math.abs(value).toLocaleString("en-US")}`;
const warn = error => ui.notifications.warn(error.message);

export async function editMission() {
  requireGC();
  const mission = getMission(),
    agents = [...game.actors].filter(actor => actor.type === "agent" && !actor.system?.companionOf?.ownerUuid);
  const team = agents
    .map(actor => {
      const ticked = mission.team.includes(actor.id) || (!mission.team.length && actor.hasPlayerOwner);
      // A first team is ticked from the player-owned agents; say why another agent starts unticked.
      const why =
        !ticked && !mission.team.length ? ` <span class="hint">${loc`(no player; tick to include)`}</span>` : "";
      return `<label><input type="checkbox" name="team-${actor.id}" data-level="${Number(actor.system.level) || 0}" ${ticked ? "checked" : ""} /> ${loc`${esc(characterName(actor))} (level ${actor.system.level ?? "?"})`}${why}</label>`;
    })
    .join("");
  // The Threat Level the record gives now, said in words: base from the team, the shift, and what applies (pp.422–423).
  const threatLine = (levels, adjust, override) => {
    const tl = threatLevel({ threatAdjust: adjust, threatOverride: override }, levels);
    if (tl.override) return loc`Threat Level ${tl.value}: fixed by the mission.`;
    const shifted = tl.base + tl.adjust;
    return (
      loc`Threat Level ${tl.value}: ${levels.length} ${countNoun(levels.length, loc`agent`, loc`agents`)}, career levels ${levels.reduce((a, b) => a + b, 0)} ÷ 5 rounded up = ${tl.base}` +
      (tl.adjust ? ", " + loc`${signed(tl.adjust)} adjustment` : "") +
      (shifted !== tl.value ? loc` (kept within 1 to 20)` : "") +
      "."
    );
  };
  const chosenLevels = () =>
    agents
      .filter(actor => mission.team.includes(actor.id) || (!mission.team.length && actor.hasPlayerOwner))
      .map(actor => Number(actor.system.level) || 0);
  // What Start mission needs comes first; the rest folds away under headings the GC opens when they matter.
  const input = await formDialog({
    title: loc`Edit the mission record`,
    ok: loc`Save mission`,
    // A mission with no name cannot be told apart in the console, the chat or the filed records.
    validate: values => (String(values.name ?? "").trim() ? null : loc`Name the mission.`),
    fields: [
      raw(`
    <p class="hint">${loc`A name, the team and the Caliber are all Start mission needs; the rest can wait.`}</p>
    <label>${loc`Mission name`} <input name="name" value="${esc(mission.name)}" placeholder="${esc(loc`Operation name`)}" /></label>
    <label data-tooltip="${esc(loc`How demanding the mission is, from I (routine) to V (the hardest). It sets the gear the team may request and the GC's action dice.`)}">${loc`Caliber`} <select name="caliber">${options(
      [1, 2, 3, 4, 5].map(n => [n, ["I", "II", "III", "IV", "V"][n - 1]]),
      mission.caliber
    )}</select></label>
    <fieldset><legend>${loc`Team`}</legend>${team || `<p>${loc`No agents exist yet.`}</p>`}</fieldset>
    <p class="hint" data-threat-preview aria-live="polite">${esc(threatLine(chosenLevels(), mission.threatAdjust, mission.threatOverride))}</p>
    <details${mission.threatAdjust || mission.threatOverride ? " open" : ""}><summary>${loc`Threat Level adjustment`}</summary>
    <label>${loc`Adjustment for a home campaign (−2 to +2)`} <input type="number" name="threatAdjust" min="-2" max="2" value="${mission.threatAdjust}" /></label>
    <label>${loc`Fixed Threat Level for a published mission (blank to calculate)`} <input type="number" name="threatOverride" min="1" max="20" value="${mission.threatOverride ?? ""}" /></label>
    </details>
    <details><summary>${loc`XP extras: dramatic scenes, time limit, bundle`}</summary>
    <label>${loc`Scripted dramatic scenes (1 is free; each extra +100 XP; none −50 XP)`} <input type="number" name="dramaticScenes" min="0" value="${mission.dramaticScenes}" /></label>
    <label><input type="checkbox" name="timeLimit" ${mission.timeLimit ? "checked" : ""} /> ${loc`Time limit complication (+50 XP)`}</label>
    <label>${loc`Common Items in the mission bundle (−1 XP each)`} <input type="number" name="bundleCommonItems" min="0" value="${mission.bundleCommonItems}" /></label>
    </details>
    <details><summary>${loc`Scenes played and notes`}</summary>
    <label>${loc`Scenes played so far`} <input type="number" name="scenesPlayed" min="0" value="${mission.scenesPlayed}" /></label>
    <label>${loc`Notes`} <input name="notes" value="${esc(mission.notes)}" /></label>
    </details>`)
    ],
    dialog: {
      // The Threat Level line follows the ticked team and the adjustment as they change.
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          line = root?.querySelector?.("[data-threat-preview]");
        if (!line) return;
        root.addEventListener("input", () => {
          const levels = [...root.querySelectorAll('input[name^="team-"]:checked')].map(
              box => Number(box.dataset.level) || 0
            ),
            adjust = Math.trunc(Number(root.querySelector('[name="threatAdjust"]')?.value) || 0),
            fixed = Number(root.querySelector('[name="threatOverride"]')?.value);
          line.textContent = threatLine(levels, adjust, Number.isSafeInteger(fixed) && fixed >= 1 ? fixed : null);
        });
      }
    }
  });
  if (!input) return null;
  const override = Number(input.threatOverride);
  // Only this dialog's fields are written: the record may have moved on while the dialog was open.
  const saved = await updateMission({
    name: String(input.name ?? "").trim(),
    caliber: Number(input.caliber),
    threatAdjust: Math.max(-2, Math.min(2, Math.trunc(Number(input.threatAdjust) || 0))),
    threatOverride: Number.isSafeInteger(override) && override >= 1 && override <= 20 ? override : null,
    dramaticScenes: Math.max(0, Number(input.dramaticScenes) || 0),
    timeLimit: !!input.timeLimit,
    bundleCommonItems: Math.max(0, Number(input.bundleCommonItems) || 0),
    scenesPlayed: Math.max(0, Number(input.scenesPlayed) || 0),
    notes: String(input.notes ?? ""),
    team: agents.filter(actor => input[`team-${actor.id}`]).map(actor => actor.id)
  });
  // A running mission keeps the Threat Level fixed at its start. When the edit would change it, one question applies
  // the new level, the starting dice and the reward together.
  if (saved.active) {
    const next = threatLevel(saved, teamLevels(saved)),
      applied = Number.isSafeInteger(saved.threatAdjustApplied) ? saved.threatAdjustApplied : saved.threatAdjust;
    if (next.value !== saved.threatLevel || (!next.override && next.adjust !== applied)) {
      const following = [...(game.actors ?? [])].filter(actor => actor.type === "npc" && actor.system?.followMission);
      const apply = await systemDialog.confirm({
        window: { title: loc`Apply the new Threat Level` },
        rejectClose: false,
        content: `<p>${esc(loc`The mission is running at Threat Level ${saved.threatLevel}. The record now works out to ${next.value}.`)}</p><p>${esc(
          loc`Apply it now: the starting dice and the standing reward follow it${following.length ? ", " + loc`and ${following.length} ${countNoun(following.length, loc`NPC`, loc`NPCs`)} that follow the mission's Threat Level change their numbers` : ""}.`
        )}</p>`,
        yes: { label: loc`Apply Threat Level ${next.value}` },
        no: { label: loc`Keep ${saved.threatLevel}` }
      });
      if (apply) {
        const before = saved.threatLevel,
          result = await fixThreatLevel();
        if (gcDiceStatus().current) await applySessionDiceAdjustments({ quiet: true });
        ui.notifications.info(
          loc`Threat Level ${before} → ${result.value}.${following.length ? ` ${loc`NPCs following it: ${following.map(actor => characterName(actor)).join(", ")}.`}` : ""}`
        );
        return getMission();
      }
    }
  }
  // Said once saved, so the GC knows what the record now gives without reopening it.
  ui.notifications.info(
    loc`${saved.name || loc`Mission`} saved. ${saved.active ? loc`Threat Level ${saved.threatLevel} (fixed at Start mission; Recalculate in More tools).` : threatLine(teamLevels(saved), saved.threatAdjust, saved.threatOverride)}`
  );
  return saved;
}

/** Begin the mission: the Threat Level is calculated once, now (p.423), and NPCs that follow the mission rescale. */
/** Ask once before a step that resets characters' uses. */
// With a warning, the warning leads and Cancel is the default, so Enter does not take a step that loses something.
const confirmStep = (title, lines, yes = title, { warning = "" } = {}) =>
  systemDialog.confirm({
    window: { title },
    content: `${warning ? `<p class="bad" role="alert">${esc(warning)}</p>` : ""}<ol>${lines.map(line => `<li>${esc(line)}</li>`).join("")}</ol>`,
    yes: { label: yes, ...(warning ? { default: false } : {}) },
    no: { label: loc`Cancel`, ...(warning ? { default: true } : {}) },
    rejectClose: false
  });

/** The running fights, named by scene and round, for a warning line; an empty string when there is none. */
const runningFights = () =>
  [...(game.combats ?? [])]
    .filter(combat => combat.started)
    .map(combat => loc`${combat.scene?.name ?? loc`no scene`}, round ${combat.round}`)
    .join("; ");

/**
 * Begin a play session in one step: start the session period (session uses and action dice reset), set up the GC
 * pool from the team and the mission's Caliber, and apply the Threat Level and campaign-quality starting dice.
 */
export async function beginSession() {
  requireGC();
  const mission = getMission(),
    players = teamActors(mission).length,
    caliber = mission.caliber;
  const fights = runningFights(),
    dice = gcDiceStatus();
  const lines = [
    ...(dice.current
      ? [loc`A session has already begun. Beginning another refills the GC's action dice and resets every agent's.`]
      : []),
    ...(fights ? [loc`A fight is running (${fights}).`] : []),
    loc`Start a new session: abilities usable once per session come back and each agent's action dice reset.`,
    loc`GC action dice: player characters at the table + 2 × Caliber ${caliber}.`,
    // What the Threat Level gives, in numbers, before the GC begins (p.61).
    mission.active && mission.threatLevel
      ? (() => {
          const extra = threatBonusActionDice(mission.threatLevel, teamLevels(mission));
          return extra
            ? loc`Threat Level ${mission.threatLevel} gives each agent ${extra} more starting action ${extra === 1 ? loc`die` : loc`dice`} (p.61); campaign qualities may add more.`
            : loc`Threat Level ${mission.threatLevel} is not far enough above the team's level to add starting action dice (p.61); campaign qualities may still change them.`;
        })()
      : loc`Apply the mission's Threat Level and campaign-quality changes to the agents' starting dice.`
  ];
  // A guest agent not on the mission's team still counts; more than the team is allowed, with a note so a typo shows.
  const gcDiceTotal = (present, cal) =>
    loc`GC action dice: ${present} + 2 × ${cal} = ${present + 2 * cal}.` +
    (players && present > players ? ` ${loc`That is more than the team's ${players} agents: count guests only.`}` : "");
  // The GC's pool counts the player characters present this session, which can be fewer than the team (p.397).
  const input = await formDialog({
    title: loc`Begin a session`,
    ok: loc`Begin session`,
    fields: [
      raw(`<ol>${lines.map(line => `<li>${esc(line)}</li>`).join("")}</ol>
    <label data-tooltip="${esc(playerAttendanceHint())}">${loc`Player characters present`} <input type="number" name="present" min="1" value="${Math.max(1, players)}" /></label>
    <p class="hint" data-gc-dice-total aria-live="polite">${esc(gcDiceTotal(players, caliber))}</p>`)
    ],
    validate: values => (!(Number(values.present) >= 1) ? loc`At least one player character must be present.` : ""),
    dialog: {
      // The total follows the number typed, so the GC sees the pool before beginning.
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          field = root?.querySelector?.('[name="present"]'),
          total = root?.querySelector?.("[data-gc-dice-total]");
        field?.addEventListener("input", () => {
          const present = Math.max(0, Math.trunc(Number(field.value)) || 0);
          if (total) total.textContent = gcDiceTotal(present, caliber);
        });
      }
    }
  });
  if (!input) return null;
  const present = Math.max(1, Math.trunc(Number(input.present)) || players || 1);
  await startUsagePeriod("session");
  await initializeGCDice({ playersPresent: present, caliber, replaceExisting: gcDiceStatus().current });
  await applySessionDiceAdjustments();
  for (const actor of teamActors(getMission()))
    await settleFavoredGearSession(actor, { missionCaliber: caliber, fresh: true });
  return true;
}

/**
 * Move on to the next scene: start the scene period (scene uses come back, a dramatic scene and NPCs' accumulated
 * damage end) and count the scene played for the mission's XP.
 */
export async function nextScene() {
  requireGC();
  const mission = getMission();
  const fights = runningFights();
  // Who loses damage: every standard NPC carrying some, in every scene, named so nothing is cleared by surprise.
  const carrying = [...(game.actors ?? [])]
    .flatMap(actor => [
      actor,
      ...[...(game.scenes ?? [])].flatMap(scene =>
        [...(scene.tokens ?? [])]
          .filter(token => !token.actorLink && token.actorId === actor.id)
          .map(token => token.actor)
          .filter(Boolean)
      )
    ])
    .filter(
      actor => actor?.type === "npc" && !npcIsSpecial(actor) && (damageSaveState(actor).track.accumulated ?? 0) > 0
    )
    .map(actor => actor.name);
  const ok = await confirmStep(
    loc`Next scene`,
    [
      ...(fights ? [loc`A fight is running (${fights}). Its standard NPCs lose their accumulated damage too.`] : []),
      loc`Abilities usable once per scene come back; a dramatic scene returns to standard; standard NPCs' accumulated damage clears.`,
      ...(carrying.length
        ? [loc`Standard NPCs whose damage clears, in every scene: ${[...new Set(carrying)].join(", ")}.`]
        : []),
      ...(mission.active ? [loc`Count the scene just played toward the mission's XP.`] : [])
    ],
    loc`Next scene`
  );
  if (!ok) return null;
  const periodsBefore = game.settings.get("spycraft2", "usagePeriods") ?? {},
    sceneStateBefore = structuredClone(game.settings.get("spycraft2", "sceneState") ?? null),
    counted = !!mission.active;
  const periodsAfter = await startUsagePeriod("scene");
  if (counted) await updateMission(m => ({ scenesPlayed: (m.scenesPlayed ?? 0) + 1 }));
  // The scene's records are kept under its own period, so going back to that period brings them back as they were:
  // scene uses, the dramatic state and standard NPCs' accumulated damage.
  await Promise.resolve(
    postUndo(loc`Next scene`, [], {
      nextScene: {
        before: { scene: periodsBefore.scene ?? null, sceneSequence: periodsBefore.sceneSequence ?? null },
        after: periodsAfter?.scene ?? null,
        counted,
        period: missionEpoch(),
        sceneState: sceneStateBefore
      }
    })
  ).catch(error => console.warn("Field Agent's Handbook | No Undo note could be left for Next scene.", error));
  return true;
}

/** Correct the count of scenes played; Next scene and ending the mission keep it in step otherwise (p.440). */
export async function correctSceneCount() {
  requireGC();
  const mission = getMission();
  const input = await formDialog({
    title: loc`Correct the scene count`,
    intro: loc`Next scene counts each scene as it ends, and ending the mission can count the last one. Change the number only to fix a mistake.`,
    fields: [{ number: "scenesPlayed", label: loc`Scenes played so far`, value: mission.scenesPlayed ?? 0, min: 0 }],
    ok: loc`Save the scene count`
  });
  if (!input) return null;
  const scenes = Math.max(0, Math.trunc(Number(input.scenesPlayed) || 0));
  return updateMission({ scenesPlayed: scenes });
}

/** Mark a promoted NPC's antagonist row so its XP is worked out per scene; returns the line for the spend card. */
export async function markAntagonistPromoted(actor) {
  requireGC();
  // A GC promotes an NPC that is in play, so it has been faced and its reward counts (pp.398, 452). The row is
  // added first when the mission does not list the NPC yet.
  await todayWrite("promoteAntagonist", { row: antagonistRow(actor), actor: actorKeys(actor) });
  return loc`${characterName(actor)} is special until the mission ends; its XP counts 300 for each scene it appears in. Add scenes on the console's Antagonists list.`;
}

export async function startMission() {
  requireGC();
  const before = getMission();
  // A second press, or a stale button, must not wipe the results of the run in progress.
  if (before.active) return decline(loc`The mission is already active. End it first to start a new run.`);
  // An ended record still holds the last run's results. Starting it again is a new run, so they are cleared first.
  // A record never started or ended has no earlier run: marks made before the first start (an antagonist faced in a
  // fight run first) are this run's own, so it starts directly and keeps them.
  const firstRun = !before.ended && !before.startedAt;
  const hadResults =
    !before.active &&
    !firstRun &&
    ((before.objectives ?? []).some(objective => objective.complete) ||
      (before.antagonists ?? []).some(antagonist => antagonist.encountered) ||
      (before.infractions ?? []).length > 0 ||
      (before.scenesPlayed ?? 0) > 0 ||
      Object.keys(before.standingPaid ?? {}).length > 0);
  const owed = (before.infractions ?? []).filter(entry => game.actors.get(entry.actor));
  let refund = false;
  if (hadResults) {
    const ok = await confirmStep(
      loc`Start the mission again`,
      [
        loc`This record holds the results of an earlier run. Starting it again begins a new run of the same mission.`,
        loc`Completed objectives, antagonists faced, infractions, scenes played and the standing payout are cleared.`,
        loc`A new mission period begins: per-mission uses come back and promoted NPCs return to standard.`,
        loc`To carry on the run that was ended, cancel and use Resume mission.`
      ],
      loc`Start the mission again`,
      { warning: loc`This clears the last run's results and cannot be undone.` }
    );
    if (!ok) return null;
    // The exposure rows go, but what they cost the agents stays unless the GC gives it back now.
    if (owed.length) {
      const answer = await systemDialog.confirm({
        window: { title: loc`Exposure from the last run` },
        rejectClose: false,
        content: `<p>${esc(
          loc`The last run logged ${owed.length} ${countNoun(owed.length, loc`exposure row`, loc`exposure rows`)}: ${owed
            .map(entry => `${game.actors.get(entry.actor)?.name}, ${entry.name} (${entry.penalty})`)
            .join("; ")}.`
        )}</p><p>${loc`Give the agents back what those rows cost before the record is cleared?`}</p>`,
        yes: { label: loc`Give it back` },
        no: { label: loc`Keep the losses` }
      });
      if (answer === null) return null;
      refund = answer === true;
    }
  }
  // The mission record and the mission's usage period begin together: mission uses come back. The period starts
  // first, since it can refuse (an interrupted start to review): a refused start must not have paid the refunds.
  await startUsagePeriod("mission");
  if (refund)
    for (const entry of owed) {
      const actor = game.actors.get(entry.actor);
      if (actor) await actor.update(refundUpdate(actor, entry));
    }
  await updateMission(mission => ({
    active: true,
    settlementFigures: null,
    triumphMessageId: null,
    // When this run began: a Triumph on a card after it counts for the team's XP (p.331).
    startedAt: Date.now(),
    ended: false,
    infractions: firstRun ? (mission.infractions ?? []) : [],
    scenesPlayed: firstRun ? (mission.scenesPlayed ?? 0) : 0,
    standingPaid: {},
    reportPosted: false,
    // The last run's Marked for Death events go; this run's liquidation rolls add their own.
    scriptedEvents: (mission.scriptedEvents ?? []).filter(entry => entry.source !== "liquidation"),
    objectives: (mission.objectives ?? []).map(objective => (firstRun ? objective : { ...objective, complete: false })),
    // A promotion lasts one mission (p.398), so a new run starts the NPC as standard again.
    antagonists: firstRun
      ? (mission.antagonists ?? [])
      : (mission.antagonists ?? []).map(({ promoted: _promoted, ...antagonist }) => ({
          ...antagonist,
          encountered: false,
          ...(antagonist.full ? {} : { scenes: 1 })
        }))
  }));
  const tl = await fixThreatLevel(),
    mission = getMission(),
    standing = missionStanding(mission);
  await say(
    `<b>${loc`Mission ${esc(mission.name || "")} begins.`}</b> ${loc`Threat Level`} <b>${tl.value}</b>${loc`${tl.override ? " (fixed)" : tl.adjust ? ` (${tl.base} ${signed(tl.adjust)})` : ""}, Caliber ${CONFIG.SPYCRAFT?.calibers?.[mission.caliber] ?? mission.caliber}.${tl.bonusDice ? loc` Each player character starts each session with ${tl.bonusDice} extra action di${tl.bonusDice === 1 ? "e" : "ce"} (p.61).` : ""} Base standing reward: Reputation ${standing.reputation} or Net Worth ${money(standing.netWorth)}. GC action dice: ${teamActors(mission).length + 2 * mission.caliber} at each Begin session (${teamActors(mission).length} agents + 2 × Caliber, p.396).`}`
  );
  await rollLiquidations(teamActors(mission));
  // Each mission started moves the team's open injuries one step toward healed (p.332).
  await advanceInjuryHealing(teamActors(mission)).catch(error =>
    ui.notifications.warn(loc`Injury healing was not moved on: ${error.message}`)
  );
  // A session already under way began without this mission's Threat Level, so its bonus dice are given now (p.61).
  if (sessionStarted()) await applySessionDiceAdjustments({ quiet: true });
  return tl;
}

/**
 * Targeted for liquidation (p.440): at each mission's start the GC rolls 1d20 for every such agent; a result of 4 +
 * the missions in a row the agent has been targeted (this one included) or less brings a Marked for Death event
 * (p.399). The count lives on the agent and drops back to 0 once the agent is no longer targeted. Undo puts the
 * counts back; the rolls stay in the chat log.
 */
export async function rollLiquidations(team) {
  const counted = actor => Number(actor.flags?.spycraft2?.liquidationMissions) || 0;
  const targeted = team.filter(actor => standingStatus(actor.system).liquidation),
    cleared = team.filter(actor => !targeted.includes(actor) && counted(actor) > 0);
  if (!targeted.length && !cleared.length) return [];
  return withUndo([...targeted, ...cleared], loc`Liquidation counts at the mission's start`, async () => {
    for (const actor of cleared) await actor.update({ "flags.spycraft2.liquidationMissions": 0 });
    const results = [];
    for (const actor of targeted) {
      const missions = counted(actor) + 1;
      await actor.update({ "flags.spycraft2.liquidationMissions": missions });
      const roll = await new Roll("1d20").evaluate(),
        check = liquidationCheck(missions, roll.total);
      results.push({ actor: actor.id, missions, total: roll.total, ...check });
      // The event joins the mission record, where the GC sees it beside the mission's complications.
      if (check.marked)
        await updateMission(m => ({
          scriptedEvents: [
            // Starting the mission again rolls again: the earlier roll's event for this agent is replaced.
            ...(m.scriptedEvents ?? []).filter(entry => !(entry.source === "liquidation" && entry.actor === actor.id)),
            {
              key: foundry.utils.randomID(),
              id: "marked-for-death",
              name: loc`Marked for Death: ${characterName(actor)}`,
              actor: actor.id,
              source: "liquidation"
            }
          ]
        }));
      await ChatMessage.create({
        speaker: { alias: loc`Game Control` },
        content: esc(
          check.marked
            ? loc`Liquidation check for ${characterName(actor)}: ${roll.total} on 1d20, needing ${check.target} or less. Marked for Death: ${characterName(actor)} is the target, and their former network the aggressors (pp.399, 440).`
            : loc`Liquidation check for ${characterName(actor)}: ${roll.total} on 1d20, needing ${check.target} or less. No Marked for Death event this mission (p.440).`
        ),
        rolls: [roll],
        whisper: gm()
      });
    }
    return results;
  });
}

/**
 * The critical objectives a mission record leaves undone, each with its exposure row (pp.435–436), and which of them
 * are still due from an agent: one already charged to that agent (an earlier End before Resume) is not charged again.
 */
function criticalExposure(mission) {
  const criticalRow = T.exposure.find(row => row.id === "complete-critical-objective-complication");
  const failedCritical = (mission.objectives ?? [])
    .filter(objective => objective.critical && !objective.complete)
    .map(objective => ({ objective, infraction: criticalRow?.infractions?.[Number(objective.grade) - 1] }))
    .filter(entry => entry.infraction);
  const charged = actorId =>
    new Set(
      (mission.infractions ?? [])
        .filter(entry => entry.actor === actorId)
        .flatMap(entry => entry.criticalObjectives ?? [])
    );
  return {
    failedCritical,
    dueFor: actor => failedCritical.filter(({ objective }) => !charged(actor.id).has(objective.id))
  };
}

/** The ended mission as a short record, for the journal entry "Plan the next mission" leaves behind. */
export function missionRecordHtml(mission, { xp = null, team = [] } = {}) {
  const list = (title, rows) =>
    rows.length ? `<h2>${esc(title)}</h2><ul>${rows.map(row => `<li>${row}</li>`).join("")}</ul>` : "";
  return [
    `<p>${esc(loc`Caliber ${mission.caliber}, Threat Level ${mission.threatLevel ?? "—"}, ${mission.scenesPlayed ?? 0} ${countNoun(mission.scenesPlayed ?? 0, loc`scene`, loc`scenes`)} played.`)}</p>`,
    xp === null ? "" : `<p>${esc(loc`Base XP earned: ${xp}.`)}</p>`,
    list(
      loc`Team`,
      team.map(actor => esc(characterName(actor)))
    ),
    list(
      loc`Objectives`,
      (mission.objectives ?? []).map(
        entry =>
          `${entry.complete ? "✔" : "○"} ${esc(entry.name)} (${esc(loc`grade ${entry.grade}`)}${entry.critical ? `, ${esc(loc`critical`)}` : ""})`
      )
    ),
    list(
      loc`Antagonists`,
      (mission.antagonists ?? []).map(entry => `${entry.encountered ? "✔" : "○"} ${esc(entry.name)}`)
    ),
    list(
      loc`Exposure`,
      (mission.infractions ?? []).map(entry => esc(`${entry.name} (${entry.penalty} ${entry.currency})`))
    ),
    mission.notes ? `<h2>${esc(loc`Notes`)}</h2><p>${esc(mission.notes)}</p>` : ""
  ].join("");
}

/**
 * Plan the next mission once this one has ended: its record goes into a journal entry in a "Mission records" folder,
 * and a fresh record starts that keeps the team and the Caliber. Asks first.
 */
export async function planNextMission() {
  requireGC();
  const mission = getMission();
  if (mission.active)
    return refuse(loc`End the mission first. Its details stay for the XP report until you plan the next one.`);
  const name = mission.name || loc`Unnamed mission`;
  const team = teamActors(mission),
    unpaid = team.filter(actor => !mission.standingPaid?.[actor.id]).length;
  const ok = await confirmStep(
    loc`Plan the next mission`,
    [
      loc`The record of ${name} goes into a journal entry in the Mission records folder, so it can be read later.`,
      loc`A new mission record starts with the same team and Caliber; objectives, antagonists, complications, exposure and scenes start empty.`,
      loc`Settle every agent's XP and standing before this: the new record no longer holds the old figures.`
    ],
    loc`Plan the next mission`,
    {
      warning: unpaid
        ? loc`Standing is paid to ${team.length - unpaid} of ${team.length} agents. Award it from Wrap-up first.`
        : ""
    }
  );
  if (!ok) return null;
  const xp = missionXP().total;
  let folder = [...(game.folders ?? [])].find(
    entry => entry.type === "JournalEntry" && entry.name === loc`Mission records`
  );
  folder ??= await CONFIG.Folder.documentClass.create({ name: loc`Mission records`, type: "JournalEntry" });
  const entry = await CONFIG.JournalEntry.documentClass.create({
    name,
    folder: folder?.id ?? null,
    pages: [{ name, type: "text", text: { content: missionRecordHtml(mission, { xp, team }) } }]
  });
  await setMission({
    ...defaultMission(),
    // A new record: Undo notes from the filed mission no longer reach it.
    recordId: foundry.utils.randomID(),
    team: [...(mission.team ?? [])],
    caliber: mission.caliber
  });
  ui.notifications.info(loc`${name} is filed under Mission records. The new mission keeps the team and Caliber.`);
  return entry;
}

/**
 * Mission drafts: keep the plan on screen under a name, load a kept plan in its place, or delete one. A plan can be
 * loaded only while no run is under way or waiting to be settled, so no results are lost.
 */
export async function missionDrafts() {
  requireGC();
  const mission = getMission(),
    drafts = getMissionDrafts(),
    rows = Object.entries(drafts).sort(([, a], [, b]) => String(a.name).localeCompare(String(b.name))),
    busy = mission.active || mission.ended;
  const input = await formDialog({
    title: loc`Manage mission drafts`,
    ok: loc`Do this`,
    fields: [
      raw(
        `<p>${loc`A draft is a mission's plan kept for later: its Caliber, team, objectives, antagonists and complications, with no results.`}</p>
        <label>${loc`What to do`} <select name="step"><option value="save" data-detail="${esc(loc`Keep the plan on screen as a draft.`)}">${loc`Save current plan`}</option>${
          rows.length
            ? `<option value="load"${busy ? " disabled" : ""} data-detail="${esc(loc`Replace the plan on screen with a saved draft.`)}">${loc`Load a draft`}</option><option value="delete" data-detail="${esc(loc`Remove a saved draft permanently.`)}">${loc`Delete a draft`}</option>`
            : ""
        }</select></label>
        <label data-when="step=save">${loc`Name of the draft`} <input name="name" maxlength="120" value="${esc(mission.name || "")}" /></label>
        ${rows.length ? `<label data-when="step=load|delete">${loc`Draft`} <select name="draft">${rows.map(([id, draft]) => `<option value="${esc(id)}">${esc(draft.name)}</option>`).join("")}</select></label>` : ""}
        ${busy ? `<p class="hint">${loc`A draft can be loaded once this mission is settled and the next one is being planned.`}</p>` : ""}`
      )
    ],
    validate: values =>
      values.step === "save" && !String(values.name ?? "").trim()
        ? loc`Give the draft a name.`
        : values.step === "load" && busy
          ? loc`Settle this mission and plan the next one before loading a draft.`
          : ""
  });
  if (!input) return null;
  if (input.step === "save") {
    const name = String(input.name).trim(),
      // The same name again replaces that draft, so a plan can be kept as it grows.
      // The list is read again: another dialog may have kept or deleted a draft while this one was open.
      now = getMissionDrafts(),
      id = Object.entries(now).find(([, draft]) => draft.name === name)?.[0] ?? foundry.utils.randomID();
    await setMissionDrafts({ ...now, [id]: { name, savedAt: Date.now(), plan: missionPlan(getMission()) } });
    ui.notifications.info(loc`${name} is kept as a draft.`);
    return { saved: id };
  }
  const draft = getMissionDrafts()[input.draft];
  if (!draft) return refuse(loc`That draft is no longer there.`);
  if (input.step === "delete") {
    const ok = await confirmStep(
      loc`Delete the draft`,
      [loc`The draft ${draft.name} is removed.`],
      loc`Delete the draft`,
      {
        warning: loc`This cannot be undone.`
      }
    );
    if (!ok) return null;
    const { [input.draft]: _gone, ...rest } = getMissionDrafts();
    await setMissionDrafts(rest);
    return { deleted: input.draft };
  }
  if (getMission().active || getMission().ended)
    return refuse(loc`Settle this mission and plan the next one before loading a draft.`);
  const ok = await confirmStep(
    loc`Load the draft`,
    [
      loc`The plan on screen is replaced by ${draft.name}.`,
      loc`Keep the plan on screen as a draft first if it should not be lost.`
    ],
    loc`Load the draft`
  );
  if (!ok) return null;
  // Read again: another GC may have started the mission while the question was open.
  if (getMission().active || getMission().ended)
    return refuse(loc`A mission was started meanwhile, so the draft was not loaded.`);
  // And the draft itself: it may have been kept again under the same name, or deleted, meanwhile.
  const current = getMissionDrafts()[input.draft];
  if (!current) return refuse(loc`That draft is no longer there.`);
  await setMission({
    ...missionPlan(current.plan),
    name: current.plan?.name || current.name,
    recordId: foundry.utils.randomID()
  });
  ui.notifications.info(loc`${current.name} is loaded. The draft stays in the list.`);
  return { loaded: input.draft };
}

/** End the mission after asking: the record stays for the XP report, settlement and the standing payout. */
export async function endMission({ clear = false } = {}) {
  requireGC();
  const mission = getMission();
  if (clear) return setMission(defaultMission());
  const open = (mission.objectives ?? []).filter(objective => !objective.complete).length;
  // A critical objective left undone is exposure for every agent, by its grade (pp.435–436).
  const { failedCritical, dueFor } = criticalExposure(mission);
  const pendingCritical = teamActors(mission).some(actor => dueFor(actor).length);
  const lines = [
    loc`The mission stops being active: NPCs that follow the mission's Threat Level go back to their own.`,
    loc`The record is kept, so the XP report, each agent's XP settlement and the standing payout still work.`,
    ...(open
      ? [
          loc`${open} ${countNoun(open, loc`objective`, loc`objectives`)} ${open === 1 ? loc`is` : loc`are`} not marked complete.`
        ]
      : []),
    loc`Resume mission reopens it with nothing changed.`
  ];
  // Next scene counts the scene just finished, so the scene being played when the mission ends is still uncounted.
  const input = await formDialog({
    title: loc`End the mission`,
    fields: [
      raw(`<ol>${lines.map(line => `<li>${esc(line)}</li>`).join("")}</ol>`),
      {
        check: "countFinalScene",
        label: loc`Count the scene being played now as the mission's last (scene ${(mission.scenesPlayed ?? 0) + 1})`,
        checked: true
      },
      ...(pendingCritical
        ? [
            {
              check: "recordCritical",
              label: loc`Record exposure for each agent for the critical objectives not completed: ${failedCritical
                .map(({ objective, infraction }) => {
                  const penalty = exposurePenalty(infraction);
                  return `${objective.name} (${penalty.reputation} / −${money(-penalty.netWorth)})`;
                })
                .join("; ")}`,
              checked: true
            }
          ]
        : [])
    ],
    ok: loc`End the mission`
  });
  if (!input) return null;
  // Only these fields are written: objectives ticked while the question was open are kept.
  await updateMission(now => ({
    active: false,
    ended: true,
    ...(input.countFinalScene === true ? { scenesPlayed: (now.scenesPlayed ?? 0) + 1 } : {})
  }));
  // The settlement's figures are kept with the ended mission, so a season quality changed later does not move them.
  await updateMission({ settlementFigures: { ...missionSettlementDefaults(), at: Date.now() } });
  if (input.recordCritical === true && pendingCritical) {
    // Each agent pays in their own affiliation's currency; the Undo note gives the standing back. What is due is
    // worked out again from the record as it is now, so an objective ticked while the dialog was open is not charged.
    const current = getMission(),
      { dueFor: dueNow } = criticalExposure(current),
      team = teamActors(current),
      recorded = [];
    await withUndo(
      team,
      loc`Critical objectives: exposure charged`,
      async () => {
        for (const actor of team) {
          const currency = actor.system.affiliationType === "freelance" ? "netWorth" : "reputation",
            due = dueNow(actor);
          if (!due.length) continue;
          let total = 0;
          for (const { infraction } of due) total += exposurePenalty(infraction)[currency];
          await actor.update({ [`system.${currency}`]: (actor.system[currency] ?? 0) + total });
          recorded.push({
            id: foundry.utils.randomID(),
            actor: actor.id,
            name: loc`Critical objectives not completed`,
            currency,
            penalty: total,
            criticalObjectives: due.map(({ objective }) => objective.id),
            at: Date.now()
          });
        }
        await updateMission(m => ({ infractions: [...(m.infractions ?? []), ...recorded] }));
      },
      // Undo takes the exposure rows off too, so a later End mission can record them again.
      () => ({ addedInfractions: { period: missionEpoch(), ids: recorded.map(entry => entry.id) } })
    );
  }
  await say(
    `<b>${loc`Mission ${esc(mission.name || "")} ended.`}</b> ${loc`Its details stay for the XP report, each agent's XP and standing until you plan the next mission. Resume mission reopens it.`}`
  );
  return true;
}

/** Reopen an ended mission exactly as it was: nothing is reset and no new usage period starts. */
export async function resumeMission() {
  requireGC();
  const mission = getMission();
  if (mission.active) return decline(loc`The mission is already active.`);
  await updateMission({ active: true, ended: false, settlementFigures: null });
  // An agent already settled for this mission takes awards again; settling again pays only the difference.
  const period = String(game.settings.get("spycraft2", "usagePeriods")?.mission ?? "initial"),
    key = encodeURIComponent(period).replaceAll(".", "%2E"),
    reopened = [];
  for (const actor of teamActors(getMission())) {
    const reward = actor.system?.missionXPRewards?.[key];
    if (!reward || reward.reopened) continue;
    await actor.update({ [`system.missionXPRewards.${key}.reopened`]: true });
    reopened.push(actor.name);
  }
  await say(
    `<b>${loc`Mission ${esc(mission.name || "")} resumed.`}</b>${reopened.length ? ` ${esc(loc`XP settlement reopened for ${reopened.join(", ")}: settling again adds only the difference.`)}` : ""}`
  );
  // Threat Level dice taken back by an adjustment made while the mission was ended are returned.
  if (sessionStarted()) await applySessionDiceAdjustments({ quiet: true });
  return true;
}

const sessionStarted = () => {
  try {
    // The session period alone: a Begin session that stopped before the GC dice were set still counts.
    return !!game.settings.get("spycraft2", "usagePeriods")?.session;
  } catch {
    return false;
  }
};

/** A long sample cut at a word for its list label, with an ellipsis; the whole text shows under the list once chosen. */
export const wordCut = (text, max = 60) => {
  const whole = String(text ?? "");
  if (whole.length <= max) return whole;
  const cut = whole.slice(0, max - 1),
    space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, "")}…`;
};

/** Edit one objective in place: the same dialog as Add, filled in, replacing the row by its id. */
export const editObjective = id => addObjective({ edit: getMission().objectives.find(entry => entry.id === id) });

export async function addObjective({ another = false, edit = null } = {}) {
  requireGC();
  const categories = [...new Set(T.objectives.map(objective => objective.category))];
  const samples = categories
    .map(
      category =>
        `<optgroup label="${esc(category)}">${options(T.objectives.filter(objective => objective.category === category).map(objective => [`${objective.category} — ${objective.name}|${objective.grade}`, `${objective.grade}: ${wordCut(objective.name)}`, objective.name]))}</optgroup>`
    )
    .join("");
  const input = await ask(
    edit ? loc`Edit ${edit.name}` : loc`Add an objective`,
    `
    <p>${loc`Each objective is worth grade × 25 XP (p.431).`}</p>
    <label>${loc`Name (state exactly how it is completed)`} <input name="name" value="${esc(edit?.name ?? "")}" autofocus /></label>
    <label>${loc`Or a sample (Table 7.6)`} <select name="sample"><option value="">${loc`Custom`}</option>${samples}</select></label>
    <label>${loc`Grade for a custom objective`} <input type="number" name="grade" min="1" max="5" value="${edit?.grade ?? 1}" /></label>
    <label><input type="checkbox" name="critical"${edit?.critical ? " checked" : ""} /> ${loc`Critical objective (failing it causes exposure)`}</label>
    <p class="hint">${loc`A mission with no critical objective is worth 50 XP less, so mark at least one.`}</p>
    ${edit ? "" : `<label><input type="checkbox" name="another"${another ? " checked" : ""} /> ${loc`Add another after this one`}</label>`}`,
    edit ? loc`Save objective` : loc`Add objective`,
    // A custom objective needs its own words: a blank one would be saved as "Objective".
    values => (!values.sample && !String(values.name ?? "").trim() ? loc`Name the objective, or pick a sample.` : "")
  );
  if (!input) return null;
  const [sampleName, sampleGrade] = String(input.sample || "").split("|");
  const objective = {
    ...(edit ?? {}),
    id: edit?.id ?? foundry.utils.randomID(),
    name: String(input.name || "").trim() || sampleName || "Objective",
    grade: input.sample ? Number(sampleGrade) : Number(input.grade),
    critical: !!input.critical,
    complete: edit?.complete ?? false,
    scenes: edit?.scenes ?? 1
  };
  if (edit)
    return updateMission(mission => ({
      objectives: mission.objectives.map(entry => (entry.id === edit.id ? objective : entry))
    }));
  const saved = await updateMission(mission => ({ objectives: [...mission.objectives, objective] }));
  if (!input.another) return saved;
  ui.notifications.info(loc`Added ${objective.name}.`);
  // The next one opens at once, so a five-objective mission is one sitting, not five trips to the console.
  return addObjective({ another: true });
}

/**
 * Objectives typed as lines: an optional grade 1 to 5 first, then the name, and a closing "!" for a critical one, as
 * in "3 Steal the plans !". A list bullet is dropped; a line with no grade is grade 1.
 */
export function parseObjectiveLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map(line => line.trim().replace(/^[-*•]\s*/, ""))
    .filter(Boolean)
    .map(line => {
      const critical = /\s*!$/.test(line);
      let rest = line.replace(/\s*!$/, "").trim();
      const graded = /^([1-5])(?:\s*[:.)-])?\s+(.+)$/.exec(rest);
      const grade = graded ? Number(graded[1]) : 1;
      if (graded) rest = graded[2].trim();
      return rest ? { name: rest, grade, critical } : null;
    })
    .filter(Boolean);
}

/** Add parsed objectives in one save; returns how many were added. */
export async function addObjectiveLines(text) {
  requireGC();
  const rows = parseObjectiveLines(text).map(row => ({
    id: foundry.utils.randomID(),
    ...row,
    complete: false,
    scenes: 1
  }));
  if (!rows.length) return 0;
  await updateMission(mission => ({ objectives: [...mission.objectives, ...rows] }));
  ui.notifications.info(rows.length === 1 ? loc`Added ${rows[0].name}.` : loc`Added ${rows.length} objectives.`);
  return rows.length;
}

/** Paste several objectives at once, one per line, from a brief or the GC's notes. */
export async function pasteObjectives() {
  requireGC();
  const input = await ask(
    loc`Paste objectives`,
    `
    <p>${loc`One objective per line (grade × 25 XP, p.431). Start a line with its grade (1 to 5) and end it with ! if it is critical; a line with no grade is grade 1.`}</p>
    <label>${loc`Objectives`} <textarea name="lines" rows="6" placeholder="${esc(loc`3 Steal the plans !`)}"></textarea></label>`,
    loc`Add objectives`,
    values => (parseObjectiveLines(values.lines).length ? "" : loc`Type at least one objective.`)
  );
  if (!input) return 0;
  return addObjectiveLines(input.lines);
}

/** Edit one antagonist row in place: the same dialog as Record for XP, filled in, replacing the row by its id. */
export async function editAntagonist(id) {
  const row = getMission().antagonists.find(entry => entry.id === id);
  // A row recorded from a compendium NPC is offered in the list again, so a save keeps its link.
  const dropped = row?.uuid ? await fromUuid(row.uuid).catch(() => null) : null;
  return addAntagonist({ uuid: row?.uuid ?? "", edit: row, dropped });
}

export async function addAntagonist({ uuid = "", another = false, dropped = null, edit = null } = {}) {
  requireGC();
  const npcs = [...game.actors].filter(actor => actor.type === "npc");
  // A compendium NPC dropped on the console is listed and chosen, though it is not in the world.
  if (dropped?.type === "npc" && !npcs.some(actor => actor.uuid === dropped.uuid)) npcs.unshift(dropped);
  // An edited row whose NPC cannot be listed keeps its link unless the GC picks another NPC.
  const unlisted = !!edit?.uuid && !npcs.some(actor => actor.uuid === edit.uuid);
  const input = await ask(
    edit ? loc`Edit ${edit.name}` : loc`Add an antagonist`,
    `
    <p>${loc`Each NPC type counts once a mission; a special NPC counts four times its reward, and a full special NPC built as a character gives 300 XP a scene (p.452).`}</p>
    <label>${loc`NPC`} <select name="uuid"><option value="">${loc`Not an existing actor`}</option>${npcs
      .map(
        actor =>
          `<option value="${esc(actor.uuid)}" data-xp="${Number.isFinite(actor.system.npcBuild?.xp) ? actor.system.npcBuild.xp : ""}" data-special="${["special", "villain"].includes(actor.system.npcType)}"${actor.uuid === uuid ? " selected" : ""}>${esc(`${actor.name}${Number.isFinite(actor.system.npcBuild?.xp) ? ` (${actor.system.npcBuild.xp} XP)` : loc` (enter XP)`}`)}</option>`
      )
      .join("")}</select></label>
    <label>${loc`Name`} <input name="name" value="${esc(edit?.name ?? "")}" /></label>
    <label>${loc`XP reward if not read from the actor`} <input type="number" name="xp" min="0" value="${edit?.xp ?? 0}" /></label>
    <label>${loc`Type`} <select name="type">${options(
      [
        ["", loc`From the actor`],
        ["standard", loc`Standard or animal`],
        ["special", loc`Special`]
      ],
      edit?.type ?? ""
    )}</select></label>
    <label><input type="checkbox" name="full"${edit?.full ? " checked" : ""} /> ${loc`‘Full’ special NPC (300 XP per scene)`}</label>
    <label>${loc`Scenes a full or promoted NPC appears in`} <input type="number" name="scenes" min="1" value="${edit?.scenes ?? 1}" /></label>
    <p class="hint" data-antagonist-preview aria-live="polite"></p>
    ${edit ? "" : `<label><input type="checkbox" name="another"${another ? " checked" : ""} /> ${loc`Add another after this one`}</label>`}`,
    edit ? loc`Save antagonist` : loc`Record for XP`,
    values => (!values.uuid && !String(values.name ?? "").trim() ? loc`Choose an NPC, or name the antagonist.` : ""),
    // The line under the fields says what the row will add, as the fields change.
    (event, app) => {
      const root = app?.element ?? event?.target,
        line = root?.querySelector?.("[data-antagonist-preview]");
      if (!line) return;
      const field = name => root.querySelector(`[name="${name}"]`);
      const update = () => {
        const picked = field("uuid")?.selectedOptions?.[0],
          type = field("type")?.value;
        line.textContent = antagonistPreview({
          xp: picked?.dataset.xp ? Number(picked.dataset.xp) : Number(field("xp")?.value),
          special: type ? type === "special" : picked?.dataset.special === "true",
          full: !!field("full")?.checked,
          scenes: Number(field("scenes")?.value)
        });
      };
      root.addEventListener("input", update);
      root.addEventListener("change", update);
      update();
    }
  );
  if (!input) return null;
  const actor = input.uuid ? await fromUuid(input.uuid) : null;
  const keep = !!edit?.uuid && (input.uuid === edit.uuid || (unlisted && !input.uuid)) && !actor;
  const antagonist = {
    ...(edit ?? {}),
    id: edit?.id ?? foundry.utils.randomID(),
    uuid: actor?.uuid ?? (keep ? edit.uuid : null),
    typeKey: actor ? typeKeyOf(actor) : keep ? (edit.typeKey ?? null) : null,
    name: String(input.name || "").trim() || actor?.name || "Antagonist",
    // The actor's own name when recorded, so a later rename of the actor can be told from a name typed here. An edit
    // that keeps the same NPC keeps that first name, so a rename since then still shows.
    actorName: actor
      ? actor.uuid === edit?.uuid && edit?.actorName
        ? edit.actorName
        : placedName(actor)
      : keep
        ? (edit.actorName ?? null)
        : null,
    xp: Number.isFinite(actor?.system.npcBuild?.xp) ? actor.system.npcBuild.xp : Number(input.xp) || 0,
    type:
      input.type ||
      (["special", "villain"].includes(actor?.system.npcType)
        ? "special"
        : keep
          ? (edit.type ?? "standard")
          : "standard"),
    full: !!input.full,
    scenes: Math.max(1, Number(input.scenes) || 1),
    encountered: edit?.encountered ?? false
  };
  if (edit)
    return updateMission(mission => ({
      antagonists: mission.antagonists.map(entry => (entry.id === edit.id ? antagonist : entry))
    }));
  const saved = await updateMission(mission => ({ antagonists: [...mission.antagonists, antagonist] }));
  if (!input.another) return saved;
  ui.notifications.info(loc`Added ${antagonist.name}.`);
  return addAntagonist({ another: true });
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

/** A complication the dialog would refuse once closed, said while it is still open; "" when it can be saved. */
function complicationRefusal(values) {
  if (!(Number(values.count) >= 1)) return loc`How many must be 1 or more.`;
  try {
    if (values.kind === "quality") qualityAddition(values.quality, { scope: "scripted", active: qualitiesInForce() });
    if (values.kind === "security") {
      const device = resolveDevice(values.security, Number(values.pr));
      if (device.xp === null || device.xp === undefined) {
        if (values.deviceXP === "" || values.deviceXP === null || values.deviceXP === undefined)
          return loc`${device.name}: its XP is printed as “${device.xpPrinted}”; enter the XP by hand.`;
      }
    }
  } catch (error) {
    return error.message;
  }
  if (values.kind === "other" && !String(values.name ?? "").trim()) return loc`Name the complication.`;
  return "";
}

export async function addComplication({ another = false } = {}) {
  requireGC();
  const mission = getMission();
  const qualityRows = GC_DATA.campaignQualities
    .filter(quality => !quality.seasonOnly)
    .map(quality => [quality.id, quality.name, loc`${signed(quality.xp)} XP`]);
  const input = await ask(
    loc`Add a complication`,
    `
    <p>${loc`Complications raise the base XP reward only when they stand in the team's way; one that is ignored is worth half (pp.435–439).`}</p>
    <label>${loc`Kind`} <select name="kind">${options(
      [
        ["quality", loc`Campaign quality`, loc`Script a campaign quality into this mission.`],
        ["security", loc`Security device`, loc`Add a lock, sensor or trap from Table 7.9.`],
        ["gear", loc`Gear restriction`, loc`Restrict available mission gear.`],
        ["exposure", loc`Exposure objective`, loc`Add an exposure objective from Table 7.7.`],
        ["bundle", loc`Mission bundle gear pick`, loc`Subtract 10 XP per Caliber of bundle gear.`],
        ["other", loc`Other`, loc`Enter a custom complication and XP amount.`]
      ],
      "security"
    )}</select></label>
    <label data-when="kind=quality">${loc`Campaign quality`} <select name="quality">${options(qualityRows)}</select></label>
    <label data-when="kind=security">${loc`Security device`} <select name="security">${options(SECURITY_DEVICES.map(device => [device.id, device.name, loc`${device.kind}; XP ${device.xp}`]))}</select></label>
    <label data-when="kind=security">${loc`Device Power Rating`} <input type="number" name="pr" min="1" value="${Math.max(1, mission.threatLevel ?? 1)}" /></label>
    <label data-when="kind=security">${loc`Device XP if the table gives no plain formula`} <input type="number" name="deviceXP" min="0" /></label>
    <label data-when="kind=gear">${loc`Gear restriction`} <select name="gear">${options(T.gearRestrictions.map(entry => [entry.id, entry.name, loc`${signed(entry.xp)} XP`]))}</select></label>
    <label data-when="kind=gear">${loc`Allowed weapons or Mechanisms, one per line (list restrictions only, up to 12)`} <textarea name="allowedNames" rows="4"></textarea></label>
    <label data-when="kind=exposure">${loc`Exposure objective`} <select name="exposure">${options(T.exposure.map(entry => [entry.id, entry.objective, loc`${entry.xpPrinted ?? signed(entry.xp)} XP`]))}</select></label>
    <label data-when="kind=bundle|other">${loc`Bundle pick or other complication name`} <input name="name" /></label>
    <label data-when="kind=bundle">${loc`Bundle pick Caliber (−10 XP per Caliber)`} <input type="number" name="caliber" min="1" max="5" value="1" /></label>
    <label data-when="kind=other">${loc`Other complication XP`} <input type="number" name="xp" value="0" /></label>
    <label>${loc`How many`} <input type="number" name="count" min="1" value="1" /></label>
    <label><input type="checkbox" name="another"${another ? " checked" : ""} /> ${loc`Add another after this one`}</label>`,
    loc`Add complication`,
    complicationRefusal
  );
  if (!input) return null;
  const saved = await saveComplication(input, mission);
  if (!input.another || !saved) return saved;
  ui.notifications.info(loc`Complication added.`);
  return addComplication({ another: true });
}

/** Edit an "other" complication's name, XP and count in place; the other kinds are removed and added again. */
export async function editOtherComplication(key) {
  requireGC();
  const row = (getMission().otherComplications ?? []).find(entry => entry.key === key);
  if (!row) return refuse(loc`That complication is no longer on the record.`);
  const input = await ask(
    loc`Edit ${row.name}`,
    `<label>${loc`Name`} <input name="name" value="${esc(row.name ?? "")}" /></label>
    <label>${loc`XP`} <input type="number" name="xp" value="${Number(row.xp) || 0}" /></label>`,
    loc`Save complication`,
    values => (!String(values.name ?? "").trim() ? loc`Name the complication.` : "")
  );
  if (!input) return null;
  return updateMission(mission => ({
    otherComplications: mission.otherComplications.map(entry =>
      entry.key === key ? { ...entry, name: String(input.name).trim(), xp: Number(input.xp) || 0 } : entry
    )
  }));
}

/** Write one complication from the dialog's values onto the mission record. */
async function saveComplication(input, mission) {
  const count = Math.max(1, Number(input.count) || 1),
    id = foundry.utils.randomID();
  try {
    switch (input.kind) {
      case "quality":
        qualityAddition(input.quality, { scope: "scripted", active: qualitiesInForce() });
        return updateMission(m => ({ qualities: [...m.qualities, { id: input.quality, scripted: true }] }));
      case "security": {
        const device = resolveDevice(input.security, Number(input.pr));
        const xp = device.xp ?? (input.deviceXP === "" || input.deviceXP === null ? null : Number(input.deviceXP));
        if (!Number.isFinite(xp))
          throw new Refusal(loc`${device.name}: its XP is printed as “${device.xpPrinted}”; enter the XP by hand.`);
        return updateMission(m => ({
          security: [
            ...m.security,
            {
              key: id,
              id: device.id,
              name: loc`${device.name} (PR ${device.powerRating})`,
              pr: device.powerRating,
              xp,
              count
            }
          ]
        }));
      }
      case "gear": {
        const row = T.gearRestrictions.find(entry => entry.id === input.gear);
        const names = row?.data?.allowed ? gearRestrictionNames(input.allowedNames, row.data.allowed) : [];
        return updateMission(m => ({
          gearRestrictions: [
            ...m.gearRestrictions,
            { key: id, id: input.gear, count: 1, ...(row?.data?.allowed ? { names } : {}) }
          ]
        }));
      }
      case "exposure":
        return updateMission(m => ({
          exposure: [...m.exposure.filter(entry => entry.id !== input.exposure), { key: id, id: input.exposure }]
        }));
      case "bundle":
        return updateMission(m => ({
          bundle: [
            ...m.bundle,
            { key: id, name: String(input.name || "Gear pick"), caliber: Number(input.caliber), count }
          ]
        }));
      default:
        return updateMission(m => ({
          otherComplications: [
            ...m.otherComplications,
            { key: id, name: String(input.name || "Complication"), xp: Math.trunc(Number(input.xp) || 0) }
          ]
        }));
    }
  } catch (error) {
    return warn(error);
  }
}

/** Toggle or remove one list entry: list is a mission array name, key matches entry.id or entry.key. */
export async function changeEntry(list, key, change, { notify = false } = {}) {
  requireGC();
  if (change === "remove") return removeEntry(list, key, { notify });
  return updateMission(mission => ({
    [list]: (mission[list] ?? []).flatMap(entry => {
      if ((entry.key ?? entry.id) !== key) return [entry];
      if (change === "remove") return [];
      // A full or promoted antagonist earns 300 XP for each scene it appears in (pp.398, 452).
      if (change === "scenesUp") return [{ ...entry, scenes: Math.max(1, Number(entry.scenes) || 1) + 1 }];
      if (change === "scenesDown") return [{ ...entry, scenes: Math.max(1, (Number(entry.scenes) || 1) - 1) }];
      return [{ ...entry, [change]: !entry[change] }];
    })
  }));
}

/** What a mission row is called in a notice: its own name, else its table name. */
const rowName = entry => entry?.name ?? entry?.objective ?? entry?.id ?? loc`the row`;

/**
 * Take a row off the mission record and leave an Undo note that puts it back where it was. The note restores the
 * row only within the same run of the mission.
 */
async function removeEntry(list, key, { notify = false } = {}) {
  const mission = getMission(),
    rows = mission[list] ?? [],
    index = rows.findIndex(entry => (entry.key ?? entry.id) === key);
  if (index < 0) return null;
  const entry = rows[index];
  await updateMission(now => ({ [list]: (now[list] ?? []).filter(row => (row.key ?? row.id) !== key) }));
  const name = rowName(entry);
  try {
    await postUndo(loc`Removed from the mission: ${name}`, [], {
      missionRow: { list, key, entry, index, period: missionEpoch() }
    });
  } catch (error) {
    console.warn("Field Agent's Handbook | No Undo note could be left for this removal.", error);
  }
  if (notify) ui.notifications.info(loc`Removed ${name}. The Undo note in the chat puts it back.`);
  return entry;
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

/** Paying back an exposure row: what the agent lost goes back (a penalty is negative, so the refund adds). */
const refundUpdate = (actor, entry) => ({
  [`system.${entry.currency}`]: (actor.system?.[entry.currency] ?? 0) - (Number(entry.penalty) || 0)
});

/**
 * Take one exposure row off the mission and give the agent back what it cost, with an Undo note. A row recorded
 * before rows had ids is found by its position.
 */
export async function removeInfraction(key) {
  requireGC();
  const rows = getMission().infractions ?? [],
    index = rows.findIndex((entry, i) => (entry.id ?? `row-${i}`) === key);
  if (index < 0) return refuse(loc`That exposure row is no longer on the mission.`);
  const entry = rows[index],
    actor = game.actors.get(entry.actor);
  await withUndo(
    actor ? [actor] : [],
    loc`Exposure removed: ${actor?.name ?? entry.actor}, ${entry.name}`,
    async () => {
      if (actor) await actor.update(refundUpdate(actor, entry));
      await updateMission(now => ({ infractions: (now.infractions ?? []).filter((_, i) => i !== index) }));
    },
    () => ({
      missionRow: { list: "infractions", key: entry.id ?? `row-${index}`, entry, index, period: missionEpoch() }
    })
  );
  ui.notifications.info(
    actor
      ? loc`Removed ${entry.name} and gave ${characterName(actor)} back ${Math.abs(Number(entry.penalty) || 0)} ${entry.currency === "netWorth" ? loc`Net Worth` : loc`Reputation`}.`
      : loc`Removed ${entry.name}; its character is no longer in this world, so nothing was given back.`
  );
  return entry;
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

/** Mission summary: base XP breakdown, each character's total, and standing rewards. */
export async function missionReport({ planned = false, whisper = true } = {}) {
  requireGC();
  const mission = getMission(),
    xp = missionXP({ planned }),
    standing = missionStanding(mission),
    tl = mission.threatLevel ?? threatLevel(mission, teamLevels(mission)).value;
  const groups = [...new Set(xp.rows.map(row => row.group))];
  const table = groups
    .map(
      group =>
        `<b>${esc(group)}</b><br>${xp.rows
          .filter(row => row.group === group)
          .map(row => `${esc(row.label)}${row.ignored ? " (ignored: half)" : ""}: ${signed(row.xp)}`)
          .join("<br>")}`
    )
    .join("<br>");
  const characters = teamActors(mission)
    .map(actor => {
      const awards = actor.system.actionDieAwardSummary?.count ?? 0,
        level = actor.system.level;
      try {
        const policy = crossroadsMissionXPPolicy(crossroadsXPContext(actor));
        const result = characterMissionXP({
          baseXP: xp.total,
          awards,
          level,
          threatLevel: tl,
          crossroadsPolicy: policy.needsReview ? null : policy
        });
        const titleBonus = policy.needsReview
          ? loc`Crossroads XP eligibility needs GC review before settlement.`
          : result.crossroadsXP
            ? loc`Crossroads +${result.crossroadsXP} XP (${policy.percent}%, rounded up).`
            : "";
        return `${esc(actor.name)}: (${xp.total} + ${result.awardXP}) × ${result.multiplier}${result.crossroadsXP ? ` + ${result.crossroadsXP}` : ""} = <b>${result.total}</b>${policy.needsReview ? loc` core XP; total pending eligibility review` : ""}${titleBonus ? `<br>${esc(titleBonus)}` : ""}`;
      } catch (error) {
        return loc`${esc(characterName(actor))}: review this character before settlement (${esc(error.message)})`;
      }
    })
    .join("<br>");
  await say(
    `<b>${loc`${planned ? "Planned" : "Earned"} mission XP — ${esc(mission.name || "mission")}`}</b> ${loc`(Threat Level ${tl}, Caliber ${mission.caliber})`}<br>${table || "Nothing recorded yet."}<br><b>${loc`Base reward: ${xp.total}`}</b>${xp.warnings.length ? `<br><span class="bad">${xp.warnings.map(esc).join("<br>")}</span>` : ""}<br><br><b>${loc`Per character`}</b> (p.440)<br>${characters}<br><br>${loc`Standing: Reputation ${signed(standing?.reputation ?? 0)} or Net Worth +${money(standing?.netWorth ?? 0)} each.`} ${loc`To settle XP, open each agent's sheet in Edit: Abilities tab, “GC session and resource tools”, Settle mission XP.`}`,
    whisper
  );
  // The earned report of an ended mission is part of settling it: Wrap-up then points on to the next mission.
  if (!planned && mission.ended && !mission.reportPosted) await updateMission({ reportPosted: true });
  return xp;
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

const HANDLING_LABEL = {
  auto: () => loc`applied by the system`,
  partly: () => loc`partly by hand`,
  hand: () => loc`by hand`
};

/** Season-long campaign qualities (p.405). */
export async function editSeasonQualities() {
  requireGC();
  const campaign = getCampaign(),
    current = new Set(campaign.qualities);
  // The qualities in force come first, so the season's choices are in sight before the other sixty.
  const ordered = [...GC_DATA.campaignQualities].sort((a, b) => Number(current.has(b.id)) - Number(current.has(a.id)));
  const boxes = ordered
    .map(
      quality =>
        `<label title="${esc(quality.summary)}"><input type="checkbox" name="q-${quality.id}" ${current.has(quality.id) ? "checked" : ""} /> ${loc`${esc(quality.name)} (${signed(quality.xp)} XP${quality.seasonOnly ? "; seasons only" : ""})`} <span class="tag">${esc(HANDLING_LABEL[qualityHandling(quality)]())}</span> — ${esc(quality.summary)}</label>`
    )
    .join("");
  const chosen = values =>
    GC_DATA.campaignQualities.filter(quality => values[`q-${quality.id}`]).map(quality => quality.id);
  const input = await formDialog({
    title: loc`Choose the season's campaign qualities`,
    ok: loc`Save qualities`,
    fields: [
      raw(
        `<p>${loc`These apply to every mission of the season and modify each mission's base XP reward. Those in force are listed first (pp.405–408).`}</p>
    <label>${loc`Find a quality`} <input name="qualitySearch" type="search" autocomplete="off" /></label>
    <p class="hint" data-quality-count aria-live="polite"></p>
    <div class="sc2-scroll-list">${boxes}</div>`
      )
    ],
    // Two qualities that cannot stand together are refused here, with the ticks kept.
    validate: values => qualityClash(chosen(values)) || "",
    dialog: {
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          search = root?.querySelector?.('[name="qualitySearch"]');
        const count = root?.querySelector?.("[data-quality-count]");
        const tally = () => {
          const labels = [...root.querySelectorAll(".sc2-scroll-list > label")],
            shown = labels.filter(label => !label.hidden).length,
            ticked = labels.filter(label => label.querySelector("input")?.checked).length;
          if (count)
            count.textContent = shown
              ? loc`${shown} shown · ${ticked} ticked`
              : loc`No quality matches · ${ticked} ticked`;
        };
        // Enter in the search box searches; it does not save the dialog.
        search?.addEventListener("keydown", event => {
          if (event.key === "Enter") event.preventDefault();
        });
        search?.addEventListener("input", () => {
          const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
          for (const label of root.querySelectorAll(".sc2-scroll-list > label"))
            label.hidden = !words.every(word => label.textContent.toLowerCase().includes(word));
          tally();
        });
        root?.querySelector?.(".sc2-scroll-list")?.addEventListener("change", tally);
        tally();
      }
    }
  });
  if (!input) return null;
  const qualities = GC_DATA.campaignQualities.filter(quality => input[`q-${quality.id}`]).map(quality => quality.id);
  const clash = qualityClash(qualities);
  if (clash) return refuse(clash);
  await setCampaign({ ...campaign, qualities });
  return getCampaign();
}
