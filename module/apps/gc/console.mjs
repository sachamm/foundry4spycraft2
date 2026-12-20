/**
 * The GC Console's registration and today's figures. The console itself is `missions/console/shell.mjs` (the sidebar
 * tab and the Alt+G window); its kept tools are `console-actions.mjs`. Here: `consoleContext()` (the figures and the
 * fight that Play's Combat section draws), the hooks that redraw the console, and `openGCConsole`.
 */
import { signed } from "./ui.mjs";
import { readSetting } from "../../settings.mjs";
import { gcConsoleTips } from "../../rules/surface-tips.mjs";
import { refuse } from "../../error-notices.mjs";
import { gcDiceStatus } from "../../services/gc-dice.mjs";
import { antagonistReward, threatLevel, threatBonusActionDice, missionStanding } from "../../rules/gc/mission.mjs";
import { campaignQuality } from "../../rules/gc/campaign.mjs";
import { campaignRuleLines } from "../../rules/campaign-rules.mjs";
import { campaignYear, periodMoney, periodMoneyModifier } from "../../rules/period-money.mjs";
import { standingStatus } from "../../rules/standing.mjs";
import { GC_DATA } from "../../rules/gc-tables.mjs";
import {
  getMission,
  missionEpoch,
  teamActors,
  teamLevels,
  missionXP,
  getSceneState,
  qualitiesInForce,
  currentCampaignEffects
} from "./state.mjs";
import { todayWrite } from "./missions/today-writes.mjs";
import { teamTriumph } from "./mission-defaults.mjs";
import * as mission from "./mission.mjs";
import * as conflicts from "./conflicts.mjs";
import * as organizations from "./organizations.mjs";
import * as turn from "./console-turn.mjs";
import { MissionsConsole } from "./missions/console/shell.mjs";
import { registerConsoleFact } from "./missions/console/registry.mjs";
import { combatantName } from "../token-labels.mjs";
import {
  VIEW_SECTIONS,
  consoleWindowPosition,
  placementMoved,
  consoleView,
  consoleSections,
  effectLabel,
  firstSessionChecklist,
  primaryAction,
  qualityHandling
} from "./console-view.mjs";
import { termMeans } from "../glossary.mjs";
import { shortcutLabel } from "../keybindings.mjs";
import { clockLabel, clockSteps } from "../game-clock.mjs";
import { loc } from "../../i18n.mjs";
import { pendingRequests } from "../gc-relay.mjs";
import { isLeadGM } from "../../writers.mjs";
import { appliedDamageEntries } from "../../rules/damage-application.mjs";
import { narratedCard, openRolls } from "../../rules/narration.mjs";

let lastCardFeedback = null;
const feedbackTurn = combat => (combat?.started ? `${combat.id}:${combat.round}:${combat.combatant?.id}` : "");

const ROMAN = ["I", "II", "III", "IV", "V"];
/** A combatant the NPC Initiative buttons roll for: an NPC no player owns, still in the fight, with no Count yet. */
const npcWithoutCount = c =>
  !Number.isFinite(c.initiative) && c.actor?.type === "npc" && !c.hasPlayerOwner && !c.isDefeated;

/** The tooltip of the NPC Initiative buttons: the NPCs they roll, then the characters left to roll themselves. */
function initiativeTip(combat) {
  const waiting = combat.turns.filter(c => !Number.isFinite(c.initiative) && c.actor && !c.isDefeated),
    count = names => {
      const tally = new Map();
      for (const name of names) tally.set(name, (tally.get(name) ?? 0) + 1);
      return [...tally].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
    };
  const npcs = waiting.filter(c => c.actor.type === "npc" && !c.hasPlayerOwner).map(c => c.actor.name),
    others = waiting.filter(c => !(c.actor.type === "npc" && !c.hasPlayerOwner)).map(c => c.name);
  return [
    npcs.length ? loc`Rolls for ${count(npcs)}.` : loc`No NPC is waiting to roll.`,
    others.length ? loc`Rolling from their own sheets: ${count(others)}.` : ""
  ]
    .filter(Boolean)
    .join(" ");
}

const QUALITY_HANDLING = {
  auto: () => loc`applied by the system`,
  partly: () => loc`partly by hand`,
  hand: () => loc`by hand`
};

/** The first two weapons carry their keys (Alt+1, Alt+2), in the tooltip and for assistive technology. */
function withWeaponKeys(acting) {
  if (!acting?.weapons) return acting;
  acting.weapons = acting.weapons.map((weapon, index) => {
    const key = acting.npc && index < 2 ? shortcutLabel(`actingWeapon${index + 1}`) : "",
      hint = game.i18n.localize("SPYCRAFT.Console.AttackHint");
    // A jammed or dropped weapon keeps its own reason: the attack does not open until it is recovered.
    if (weapon.errorLabel) return { ...weapon, key };
    return { ...weapon, key, tip: key ? `${hint} (${key})` : hint };
  });
  return acting;
}

/**
 * An antagonist row's name: the one recorded, or, when the placed copy it was recorded from has since been renamed,
 * that new name with the recorded one after it ("Captain Orlov (Commando)"), so the GC finds the named NPC (XG6-02).
 * Only a change from the actor's name at recording counts, so a name the GC typed for the row shows as typed until
 * the NPC itself is renamed. A placed copy's name is its token's.
 */
export function antagonistLabel(entry, actor) {
  const recorded = String(entry?.name ?? "");
  const now = String(mission.placedName(actor) ?? "").trim();
  const then = String(entry?.actorName ?? "").trim();
  const renamed = !!now && !!then && now !== then && now !== recorded;
  return renamed && recorded ? `${now} (${recorded})` : recorded || now;
}

/** The actor an antagonist row was recorded from, if it is still there. */
function recordedActor(uuid) {
  if (!uuid) return null;
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

const VIEW_SETTING = "gcConsoleView";
/** What the choice was made in: this fight, or this mission outside a fight. It does not hold in the next one. */
const viewKey = () => game.combat?.id ?? missionEpoch();
const SECTION_SETTING = "gcConsoleSections";
function storedSections() {
  return readSetting(SECTION_SETTING, {}) ?? {};
}

/** A tooltip with its shortcut, when one is bound: "Ends this turn (Alt+N)". */
const withKey = (text, id) => {
  const key = shortcutLabel(id);
  return key ? `${text} (${key})` : text;
};

/** A clock time for "Session begun 19:42", in the GC's own locale. */
const timeOfDay = stamp => {
  try {
    return new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export { consoleView, consoleSections, firstSessionChecklist, primaryAction };

/** Everything the console shows, as plain data (also used by tests). */
export function consoleContext() {
  const m = getMission(),
    team = teamActors(m),
    levels = teamLevels(m),
    live = threatLevel(m, levels);
  const tl = m.active && m.threatLevel ? m.threatLevel : live.value;
  const earned = missionXP(),
    planned = missionXP({ planned: true }),
    standing = missionStanding(m),
    dice = gcDiceStatus(),
    scene = getSceneState();
  const qualities = qualitiesInForce(),
    { effects, conflicts: effectConflicts } = currentCampaignEffects();
  const named = (list, find) =>
    (list ?? []).map(entry => ({
      ...entry,
      key: entry.key ?? entry.id,
      name: entry.name ?? find?.(entry.id) ?? entry.id
    }));
  const T = GC_DATA.tables,
    combatNow = game.combat ?? null,
    conflictList = conflicts.conflictRows();
  const state = combatNow ? "combat" : m.active ? "active" : m.ended ? "ended" : "planning",
    view = consoleView(state, readSetting(VIEW_SETTING, null), viewKey());
  const acting = withWeaponKeys(turn.actingBlock(combatNow)),
    started = !!combatNow?.started,
    // Only receipts for the agents on the team now: one who left does not stand in for one who joined.
    paid = team.filter(actor => m.standingPaid?.[actor.id]).length;
  const checklist = firstSessionChecklist({
    mission: m,
    diceCurrent: dice.current,
    // Made and placed: an NPC's token on some scene, not only an NPC in the Actors list.
    npcActors: [...(game.scenes ?? [])].some(scene =>
      [...(scene.tokens ?? [])].some(
        token => token.actor?.type === "npc" || game.actors?.get?.(token.actorId)?.type === "npc"
      )
    )
      ? 1
      : 0,
    // A fight that has begun, read from the world (another GC's counts too); a played scene alone is not a fight.
    combatSeen: readSetting("gcFirstCombatSeen", false) === true || [...(game.combats ?? [])].some(c => c.started)
  });
  // Done once is done for good: a new mission or session does not bring the list back.
  // The checklist's own Start mission button stands in for the plain one only while the checklist is shown.
  if (readSetting("gcFirstSessionDone", false)) Object.assign(checklist, { complete: true, startIsNext: false });
  else if (checklist.complete && game.user?.isGM)
    Promise.resolve(game.settings.set("spycraft2", "gcFirstSessionDone", true)).catch(() => {});
  // The session's own starting number, once begun: what it was set up with, not what the team would give now.
  const starting =
      dice.current && Number.isSafeInteger(dice.playersPresent)
        ? dice.playersPresent + 2 * (Number(dice.caliber) || m.caliber)
        : team.length + 2 * m.caliber,
    sessionAt = dice.current && dice.startedAt ? timeOfDay(dice.startedAt) : "";
  return {
    primary: primaryAction({
      view,
      checklistShown: view === "prep" && !checklist.complete,
      missionActive: !!m.active,
      missionEnded: !!m.ended,
      diceCurrent: !!dice.current,
      settled: !!m.reportPosted && team.length > 0 && paid >= team.length,
      combat: combatNow ? { started, npcUnrolled: combatNow.turns.filter(npcWithoutCount).length } : null
    }),
    session: {
      begun: !!dice.current,
      at: sessionAt
    },
    cardFeedback: lastCardFeedback?.turn === feedbackTurn(combatNow) ? lastCardFeedback.text : "",
    // Each tooltip says what the button changes, then its key, so the shortcuts are learnt where they are used.
    tips: {
      nextTurn: withKey(loc`Ends this turn and moves to the next combatant`, "nextTurn"),
      previousTurn: withKey(loc`Steps the fight back one turn`, "previousTurn"),
      spendDice: withKey(loc`Opens Spend dice with the acting NPC chosen`, "spendDice"),
      spendDiceAny: withKey(loc`Opens Spend dice: choose what the GC action dice buy and for whom`, "spendDice"),
      cardNextStep: withKey(
        loc`Their newest chat card: presses its main button (Roll damage, Apply) and says which. With none waiting, it presses your own newest card`,
        "cardPrimary"
      )
    },
    shortcuts: Object.fromEntries(
      [
        "nextTurn",
        "previousTurn",
        "cardPrimary",
        "gcConsole",
        "gcBoost",
        "activeSheet",
        "spendDice",
        "mobAttack",
        "actingWeapon1",
        "actingWeapon2"
      ].map(id => [id, shortcutLabel(id)])
    ),
    view,
    views: [
      { id: "prep", label: loc`Prep`, hint: loc`Mission record, opposition and campaign` },
      { id: "play", label: loc`Play`, hint: loc`Combat, scene and GC action dice` },
      { id: "wrap", label: loc`Wrap-up`, hint: loc`XP, standing and exposure` }
    ].map(entry => ({ ...entry, active: entry.id === view })),
    shown: Object.fromEntries(Object.keys(VIEW_SECTIONS).map(id => [id, id === view])),
    hiddenSections: Object.fromEntries(
      // A running fight keeps Combat, and with it Next turn, on screen in every view.
      [...new Set(Object.values(VIEW_SECTIONS).flat())].map(id => [
        id,
        !(VIEW_SECTIONS[view].includes(id) || (id === "combat" && !!combatNow?.started))
      ])
    ),
    checklist,
    // Skill and attack cards the GC has not narrated yet, so none is forgotten in a busy chat log.
    // The count covers every card the bulk action would narrate, not only the rows shown.
    openRolls: (rows => ({
      rows: rows.slice(0, OPEN_ROLL_ROWS),
      total: rows.length,
      ready: rows.filter(row => row.ready).length
    }))(game.user?.isGM ? openRolls(game.messages ?? [], { limit: Infinity }) : []),
    status: {
      // Player requests waiting for this GC's Allow, so none sits unseen in a busy chat log.
      requests: game.user?.isGM ? pendingRequests() : 0,
      mission: m.name || loc`No mission logged`,
      missionState: m.active ? loc`active` : m.ended ? loc`ended` : loc`not started`,
      // The scene's kind, not the campaign's era: "period" reads as the decade in a Historical campaign.
      scene: m.scenesPlayed
        ? scene.dramatic
          ? loc`Scene ${m.scenesPlayed + 1} · dramatic`
          : loc`Scene ${m.scenesPlayed + 1} · standard`
        : scene.dramatic
          ? loc`Dramatic`
          : loc`Standard`,
      // Awards can take the pool past its starting number; "left of" would then read oddly.
      dice: m.ended
        ? loc`mission ended`
        : !dice.current
          ? loc`none until Begin session`
          : dice.value > starting
            ? loc`${dice.value} (started with ${starting})`
            : loc`${dice.value} left of ${starting}`,
      session: dice.current ? (sessionAt ? loc`begun ${sessionAt}` : loc`begun`) : loc`not begun`
    },
    // One-line meanings of the terms the mission facts use, from the shared list.
    terms: {
      threatLevel: termMeans(loc`Threat Level`),
      caliber: termMeans(loc`Caliber`),
      standing: termMeans(loc`Standing`)
    },
    calcTips: gcConsoleTips({
      mission: m,
      live,
      threatLevel: tl,
      planned,
      earned,
      bonusDice: threatBonusActionDice(tl, levels),
      standing: { ...standing, netWorthLabel: Number(standing?.netWorth ?? 0).toLocaleString() },
      terms: {
        threatLevel: termMeans(loc`Threat Level`),
        standing: termMeans(loc`Standing`)
      }
    }),
    wrap: {
      // What is still open is said first, since ending the mission settles XP on what is ticked now.
      objectives: (open =>
        !m.objectives.length
          ? loc`No objectives logged`
          : !open
            ? loc`Every objective is completed`
            : open === 1
              ? loc`1 objective is not completed; tick it in Objectives if the team achieved it`
              : loc`${open} objectives are not completed; tick in Objectives those the team achieved`)(
        m.objectives.filter(objective => !objective.complete).length
      ),
      standing:
        team.length && paid >= team.length
          ? loc`Standing: everyone paid`
          : loc`Standing: ${Math.min(paid, team.length)} of ${team.length} paid`,
      infractions: (count => (!count ? loc`None yet` : count === 1 ? loc`1 infraction` : loc`${count} infractions`))(
        (m.infractions ?? []).length
      )
    },
    isGM: game.user.isGM,
    sections: consoleSections(
      {
        missionActive: !!m.active,
        combat: !!combatNow,
        conflictsRunning: conflictList.some(row => !row.winner)
      },
      storedSections()
    ),
    clock: {
      title: loc`Game clock`,
      now: clockLabel(),
      steps: clockSteps(),
      advance: loc`Move the clock…`,
      setDate: loc`Set the date…`,
      open: loc`Timers`
    },
    mission: {
      ...m,
      caliberLabel: ROMAN[m.caliber - 1] ?? m.caliber,
      threatLevel: tl,
      threatNote: m.threatOverride
        ? loc`set by hand`
        : `${live.adjust ? loc`base ${live.base} from the team, ${signed(live.adjust)} adjustment` : loc`from the team's levels`}${m.active && m.threatLevel && m.threatLevel !== live.value ? loc`; the team would now be ${live.value}` : ""}`,
      bonusDice: threatBonusActionDice(tl, levels),
      team: team.map(actor => {
        const status = standingStatus(actor.system);
        return {
          name: actor.name,
          level: actor.system.level,
          reputation: actor.system.reputation,
          netWorth: actor.system.netWorth,
          // Negative standing (p.440): shown beside the name, so the GC sees who has lost mission gear.
          standingStatus: status.liquidation ? loc`targeted for liquidation` : status.burned ? loc`burned` : ""
        };
      }),
      standing: { ...standing, netWorthLabel: Number(standing?.netWorth ?? 0).toLocaleString() },
      canRaiseCaliber: m.caliber < 5,
      nextCaliberLabel: ROMAN[m.caliber] ?? m.caliber + 1,
      objectives: m.objectives.map(objective => ({ ...objective, xp: objective.grade * 25 })),
      antagonists: m.antagonists.map(entry => ({
        ...entry,
        name: antagonistLabel(entry, recordedActor(entry.uuid)),
        perScene: !!(entry.full || entry.promoted),
        moreScenes: (Number(entry.scenes) || 1) > 1,
        reward: antagonistReward(entry)
      })),
      qualities: named(m.qualities, id => campaignQuality(id)?.name).map(entry => ({
        ...entry,
        xp: entry.scripted === false ? 0 : (campaignQuality(entry.id)?.xp ?? 0),
        added: entry.scripted === false
      })),
      security: named(m.security),
      gearRestrictions: named(m.gearRestrictions, id => T.gearRestrictions.find(row => row.id === id)?.name),
      exposure: named(m.exposure, id => T.exposure.find(row => row.id === id)?.objective),
      bundle: named(m.bundle),
      otherComplications: named(m.otherComplications),
      scriptedEvents: named(m.scriptedEvents),
      infractions: (m.infractions ?? []).map((entry, index) => ({
        ...entry,
        key: entry.id ?? `row-${index}`,
        currencyLabel: entry.currency === "netWorth" ? loc`Net Worth` : loc`Reputation`,
        actorName: game.actors.get(entry.actor)?.name ?? entry.actor
      }))
    },
    xp: {
      // Before the mission starts nothing is earned yet: the figure is what the mission plans to give.
      label: m.active || m.ended ? loc`Base XP earned so far` : loc`Planned base XP`,
      started: !!(m.active || m.ended),
      earned: earned.total,
      planned: planned.total,
      warnings: planned.warnings,
      perScene: m.scenesPlayed ? Math.round(earned.total / m.scenesPlayed) : null
    },
    dice: {
      ...dice,
      expected: starting,
      formula:
        dice.current && Number.isSafeInteger(dice.playersPresent)
          ? loc`${dice.playersPresent} player characters present + 2 × Caliber ${ROMAN[(Number(dice.caliber) || m.caliber) - 1] ?? m.caliber}`
          : loc`${team.length} agents on the team + 2 × Caliber ${ROMAN[m.caliber - 1] ?? m.caliber}`,
      // Set up for another Caliber and untouched since: one line and the button that brings it in step.
      stale:
        dice.current &&
        dice.lastReason === "Session start" &&
        Number.isSafeInteger(dice.playersPresent) &&
        Number(dice.caliber) !== m.caliber
          ? {
              line: loc`The pool was set up for Caliber ${ROMAN[Number(dice.caliber) - 1] ?? dice.caliber}; the mission is now Caliber ${ROMAN[m.caliber - 1] ?? m.caliber}.`,
              button: loc`Reset to ${dice.playersPresent + 2 * m.caliber} dice`
            }
          : null
    },
    scene,
    season: qualities
      .filter(quality => quality.source === "season")
      .map(quality => ({
        name: quality.name,
        xp: signed(quality.xp),
        summary: quality.summary,
        handling: QUALITY_HANDLING[qualityHandling(quality)]()
      })),
    ruleLines: [
      ...campaignRuleLines(effects, { money: amount => periodMoney(amount, { effects }) }),
      ...(effects.historicalMoney
        ? [
            campaignYear() === null
              ? loc`Historical: set the clock's date so money follows Table 7.4.`
              : loc`Money values and costs ×${periodMoneyModifier({ effects })} for ${campaignYear()} (Table 7.4).`
          ]
        : [])
    ],
    effectConflicts: effectConflicts.map(row => ({ ...row, key: effectLabel(row.key) })),
    combat: combatNow
      ? {
          round: combatNow.round,
          started,
          surprise: combatNow.flags?.spycraft2?.surprise ?? null,
          acting,
          combatants: turn.combatRows(combatNow),
          readied: combatNow.started ? turn.readiedRows(combatNow) : [],
          // Before the fight begins a mob cannot attack, and it attacks on a member's turn: only the acting
          // combatant's own mob gets a button.
          mobs: started
            ? turn
                .mobGroups(combatNow)
                .filter(group => group.members.some(member => member.id === combatNow.combatant?.id))
                .map(group => ({ group, count: turn.mobAttackers(combatNow, group).length }))
                // One member acting on this Count is an ordinary attack, not a mob: no mob button for it.
                .filter(({ count }) => count > 1)
                .map(({ group, count }) => {
                  // The button counts the members who attack now, and says why when it cannot run.
                  return {
                    key: group.key,
                    label: loc`Mob attack: ${group.name} ×${count}`,
                    short: loc`Mob: ${group.name} ×${count}`,
                    blocked: turn.mobAttackBlocked(combatNow, group)
                  };
                })
            : [],
          unrolled: combatNow.turns.filter(c => !Number.isFinite(c.initiative) && !c.isDefeated).length,
          // The NPC Initiative buttons are off, with the reason, when no NPC is waiting for a roll.
          // How many NPCs the Initiative buttons roll for; with none left the buttons give way to a status line.
          npcWaiting: combatNow.turns.filter(npcWithoutCount).length,
          npcRollBlocked: combatNow.turns.some(npcWithoutCount)
            ? ""
            : loc`Every NPC in this fight already has an Initiative Count.`,
          // Who the NPC Initiative buttons roll for, and who rolls on their own sheet, named before the press.
          initiativeTip: initiativeTip(combatNow),
          unrolledNames: combatNow.turns
            .filter(c => !Number.isFinite(c.initiative) && !c.isDefeated)
            .map(c => c.name)
            .join(", "),
          scene: combatNow.scene?.name ?? loc`no scene`,
          // Which fight this is, when the world holds more than one, so the header names the one Next turn moves.
          encounter: (() => {
            const all = [...(game.combats ?? [])],
              index = all.findIndex(fight => fight.id === combatNow.id);
            return all.length > 1 && index >= 0 ? loc`Fight ${index + 1} of ${all.length}` : "";
          })(),
          // A fight with no scene is shown on every scene, so it is named as such.
          unscened: !combatNow.scene,
          // The fight the console runs is named when it is not this scene's, so Next turn is not pressed on another.
          elsewhere: !!(combatNow.scene && globalThis.canvas?.scene && combatNow.scene.id !== canvas.scene.id)
        }
      : null,
    conflicts: conflictList,
    organizations: organizations.organizationRows(),
    counts: {
      objectives: `${m.objectives.filter(objective => objective.complete).length}/${m.objectives.length}`,
      antagonists: m.antagonists.length,
      conflicts: conflictList.filter(row => !row.winner).length
    }
  };
}

// The Combat section shows the acting combatant, so the console follows the fight instead of waiting for a press.
let refreshTimer = null;
// A redraw between pressing and releasing a button would swallow the click: it waits for the release.
let pointerHeld = false;
function holdWhilePressed() {
  if (holdWhilePressed.done || !globalThis.document?.addEventListener) return;
  holdWhilePressed.done = true;
  document.addEventListener("pointerdown", event => (pointerHeld = !!event.target?.closest?.(".gc-console-body")), {
    capture: true
  });
  document.addEventListener("pointerup", () => (pointerHeld = false), { capture: true });
  document.addEventListener("pointercancel", () => (pointerHeld = false), { capture: true });
}
/** Redraw the GC Console (sidebar tab and/or popped-out window), however it was opened. */
export function renderGCConsole() {
  const primary = globalThis.ui?.gc ?? null,
    popout = primary?.popout ?? null,
    saved = globalThis.game?.spycraft2?.gc?.console ?? null;
  // `AbstractSidebarTab#render` already redraws `this.popout` when rendered, so avoid redrawing it twice.
  if (primary?.rendered) primary.render(false);
  else if (popout?.rendered) popout.render(false);
  if (saved && saved !== primary && saved !== popout && saved.rendered !== false) saved.render?.(false);
}

function refreshSoon() {
  if (refreshTimer) return;
  holdWhilePressed();
  refreshTimer = setTimeout(function redraw() {
    if (pointerHeld) {
      refreshTimer = setTimeout(redraw, 120);
      return;
    }
    refreshTimer = null;
    // The sidebar console and a popped-out copy both follow the fight.
    renderGCConsole();
  }, 120);
}
const inFight = actor =>
  !!actor && [...(game.combat?.combatants ?? [])].some(combatant => combatant.actor?.uuid === actor.uuid);

const OPEN_ROLL_ROWS = 12;

/**
 * What the console says to a screen reader, once each time it changes (the shell's fact `liveLine`): whose turn it is,
 * or before the fight begins who still has to roll Initiative, and the player requests waiting.
 */
export function liveLine(fight = game.combat, requests = 0) {
  const waiting =
    fight && !fight.started ? fight.turns.filter(c => !Number.isFinite(c.initiative) && !c.isDefeated) : [];
  const turnLine = !fight
    ? ""
    : fight.started
      ? fight.combatant
        ? loc`Round ${fight.round}: ${combatantName(fight.combatant)}'s turn.`
        : ""
      : waiting.length
        ? loc`Still to roll Initiative: ${waiting.map(c => c.name).join(", ")}.`
        : fight.turns?.length
          ? loc`Every combatant has an Initiative Count.`
          : "";
  const asking =
    requests === 1 ? loc`1 player request waiting.` : requests ? loc`${requests} player requests waiting.` : "";
  return [turnLine, asking].filter(Boolean).join(" ");
}

/** Register before Foundry constructs its sidebar applications. */
export function registerGCConsoleTab() {
  for (const hook of ["createCombat", "deleteCombat"]) Hooks.on(hook, refreshSoon);
  Hooks.on("spycraft2.relayPending", refreshSoon);
  // Another scene's fight, run by another GC, does not redraw this console under the pointer.
  const viewed = fight => !game.combat || !fight || fight.id === game.combat.id;
  Hooks.on("updateCombat", fight => viewed(fight) && refreshSoon());
  // The team's first Triumph of the mission is kept on the mission record, where every client can read it.
  for (const hook of ["createChatMessage", "updateChatMessage"])
    Hooks.on(hook, message => {
      if (!isLeadGM() || !message?.flags?.spycraft2?.triumphed) return;
      const mission = getMission();
      if (!mission.active || mission.triumphMessageId || !teamTriumph(message, mission)) return;
      todayWrite("setTriumph", { messageId: message.id }).catch(() => {});
    });
  Hooks.on("updateCombat", (fight, changed) => {
    if (changed?.round >= 1 && isLeadGM() && !readSetting("gcFirstCombatSeen", false))
      Promise.resolve(game.settings.set("spycraft2", "gcFirstCombatSeen", true)).catch(() => {});
  });
  for (const hook of ["createCombatant", "deleteCombatant", "updateCombatant"])
    Hooks.on(hook, combatant => viewed(combatant?.parent) && refreshSoon());
  // A card about the acting combatant changes what its next-step button says (Apply damage to …).
  // Only the acting combatant's cards: the console names no one else's.
  const aboutFight = message => {
    const speaker = message?.speaker ?? {},
      acting = game.combat?.combatant;
    if (!acting) return false;
    return speaker.token ? acting.tokenId === speaker.token : !!speaker.actor && acting.actorId === speaker.actor;
  };
  // A roll card opened, marked done or narrated changes the Open rolls list.
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"])
    Hooks.on(hook, message => game.user?.isGM && narratedCard(message?.flags?.spycraft2) && refreshSoon());
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"])
    Hooks.on(hook, (message, changed) => {
      if (!game.user?.isGM || !game.combat?.started || !aboutFight(message)) return;
      if (
        hook === "updateChatMessage" &&
        [...Object.keys(changed ?? {}), ...Object.keys(changed?.flags?.spycraft2 ?? {})].some(key =>
          key.includes("damageApplied")
        )
      ) {
        const entry = appliedDamageEntries(message.flags?.spycraft2).at(-1);
        if (entry)
          lastCardFeedback = {
            turn: feedbackTurn(game.combat),
            // The card's own summary gives what got through (and the rolled figure); the bare rolled number misled.
            text: entry.summary ? `${entry.summary}.` : loc`Applied ${entry.damage} damage to ${entry.name}.`
          };
      }
      refreshSoon();
    });
  // The GC's own targets decide whom Apply damage names, so a change of target redraws during a fight.
  Hooks.on("targetToken", user => {
    if (user?.isSelf && game.user?.isGM && game.combat?.started) refreshSoon();
  });
  // Only a change the console shows: a flag-only write (a card's bookkeeping, a remembered choice) is not redrawn.
  Hooks.on("updateActor", (actor, changed) => {
    if (inFight(actor) && (changed?.system || changed?.name || changed?.img)) refreshSoon();
    // An NPC on the Antagonists list renamed outside a fight: its row follows the new name (XG6-02).
    else if (changed?.name && game.user?.isGM && mission.antagonistRecorded(actor)) refreshSoon();
  });
  // A placed NPC renamed on the map: its Antagonists row follows the new name (XG6-02).
  Hooks.on("updateToken", (_token, changed) => {
    if (game.user?.isGM && "name" in (changed ?? {})) refreshSoon();
  });
  for (const hook of ["createActiveEffect", "deleteActiveEffect"])
    Hooks.on(hook, effect => {
      if (inFight(effect?.parent)) refreshSoon();
    });
  // A weapon added, changed or removed, or an effect switched on or off, changes what the acting block offers.
  for (const hook of ["updateActiveEffect", "createItem", "updateItem", "deleteItem"])
    Hooks.on(hook, document => {
      if (document?.documentName === "Item" && document.type !== "weapon") return;
      if (inFight(document?.parent)) refreshSoon();
    });
  Hooks.on("closeGCConsole", app => {
    if (!app?.isPopout || !app.position) return;
    // The close can come before the pending save of a last move.
    clearTimeout(app._positionTimer);
    rememberPlacement(app);
  });
  // The redesigned console (missions/console/shell.mjs) is the sidebar tab and the Alt+G window.
  CONFIG.ui.gc = MissionsConsole;
  registerConsoleFact("liveLine", () => liveLine(game.combat, game.user?.isGM ? pendingRequests() : 0));
  const Sidebar = CONFIG.ui.sidebar;
  const tabs = Object.entries(Sidebar.TABS).filter(([name]) => name !== "gc");
  // Beside the tracker it works with, so Chat keeps its usual place at the front.
  const after = tabs.findIndex(([name]) => name === "combat");
  tabs.splice(after < 0 ? tabs.length : after + 1, 0, [
    "gc",
    { tooltip: loc`GC Console`, icon: "fa-solid fa-user-secret", gmOnly: true }
  ]);
  Sidebar.TABS = Object.fromEntries(tabs);
}

/** Opening the Console from another surface moves the keyboard into its tool search. */
function focusOpenedConsole(app) {
  const root = app?.element;
  if (root?.contains?.(root.ownerDocument?.activeElement)) return;
  const search = root?.querySelector?.(".sc2-tool-search input");
  search?.focus?.({ preventScroll: true });
  // On a prepared fight the search sits below the Combat section: bring it into view with the focus.
  search?.scrollIntoView?.({ block: "nearest" });
}

/**
 * Remember where the GC put the console window. Only a window moved or sized since it opened is remembered, marked as
 * placed: one left where it opened keeps following the default, which stays clear of the sidebar and the chat column.
 */
function rememberPlacement(app) {
  const opened = app?._sc2OpenedAt,
    now = app?.position;
  if (!opened || !now || !Number.isFinite(now.left) || !Number.isFinite(now.top)) return;
  // Once a place has been saved during this opening, later moves update it, a move back to the start included.
  if (!app._sc2Placed && !placementMoved(opened, now)) return;
  app._sc2Placed = true;
  const { left, top, width, height } = now;
  game.settings.set("spycraft2", "gcConsolePosition", { left, top, width, height, placed: true }).catch(() => null);
}

/**
 * Open the console. By default it opens in its own window, so the chat log, where the cards are resolved, stays in
 * the sidebar beside it; the "GC Console in its own window" setting turns that off. The sidebar tab still works.
 */
export async function openGCConsole({ window: windowed = readSetting("gcConsoleWindow", true) } = {}) {
  if (!game.user.isGM) return refuse(loc`The GC Console is for the Game Control.`);
  const instance = ui.gc;
  game.spycraft2.gc.console = instance;
  if (windowed && typeof instance.renderPopout === "function") {
    const opened = !instance.popout?.rendered;
    const popout = (await instance.renderPopout()) ?? instance.popout;
    // A fresh window goes where this GC last left it.
    // A place saved before only moved windows were remembered is not the GC's choice: the default is used.
    const saved = readSetting("gcConsolePosition", {}) ?? {};
    const kept = saved.placed === true ? saved : {};
    const view = popout?.element?.ownerDocument?.defaultView ?? globalThis.window;
    if (opened && view) {
      popout?.setPosition?.(
        consoleWindowPosition(
          { width: view.innerWidth, height: view.innerHeight },
          kept,
          // Clear of the sidebar, its tab strip and, with the sidebar folded, the column where chat cards pop up:
          // a player's request is answered there.
          ["#sidebar", "#sidebar-tabs", "#chat-notifications"]
            .map(selector => view.document.querySelector(selector)?.getBoundingClientRect?.())
            .filter(box => box && box.width > 0)
            .reduce((left, box) => Math.min(left, box.left), Infinity)
        )
      );
      const { left, top, width, height } = popout?.position ?? {};
      if (popout) {
        popout._sc2OpenedAt = { left, top, width, height };
        popout._sc2Placed = false;
      }
    }
    // A minimised window is opened out again, not just raised as its title bar.
    if (popout?.minimized) await popout.maximize?.();
    popout?.bringToFront?.();
    focusOpenedConsole(popout ?? instance);
    return popout ?? instance;
  }
  await instance.render({ force: true });
  instance.activate();
  focusOpenedConsole(instance);
  return instance;
}
