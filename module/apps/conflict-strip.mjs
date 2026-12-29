/**
 * The Dramatic Conflict strip on an agent's Play tab: what a player may read of a conflict their agent is in, and the
 * request that brings a closed Strategy prompt back.
 */
import { loc } from "../i18n.mjs";
import { askGC, registerRelay } from "./gc-relay.mjs";
import { publicConflicts } from "./gc/state.mjs";
import { ownSubmittedStrategy, setLateStrategySender, strategyPromptOpen } from "./conflict-choice.mjs";

/** The game's name for each kind of conflict. */
const typeName = type =>
  ({
    chase: loc`Chase`,
    brainwashing: loc`Brainwashing`,
    hacking: loc`Hacking`,
    infiltration: loc`Infiltration`,
    interrogation: loc`Interrogation`,
    manhunt: loc`Manhunt`,
    seduction: loc`Seduction`
  })[type] ?? loc`Dramatic Conflict`;

/** Whether a conflict side's linked character is this agent, or a vehicle this agent drives. */
function playsSide(uuid, actor) {
  if (!uuid) return false;
  if (uuid === actor.uuid) return true;
  const linked = globalThis.fromUuidSync?.(uuid);
  return linked?.type === "vehicle" && !!linked.system?.driver && linked.system.driver === actor.uuid;
}

/**
 * The running Dramatic Conflicts an agent takes part in, for the read-only strip on its Play tab. Built from the
 * player-readable record alone: no Strategy, guess, rating or feat is in it.
 * @returns {{id: string, heading: string, status: string, sent: boolean, promptOpen: boolean, canAsk: boolean, cue: string, safety: string}[]}
 */
export function conflictStrips(
  actor,
  { user = globalThis.game?.user, conflicts = publicConflicts(), promptOpen = strategyPromptOpen } = {}
) {
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner) return [];
  const strips = [];
  for (const [id, conflict] of Object.entries(conflicts ?? {})) {
    if (conflict.winner) continue;
    const side = ["predator", "prey"].find(key => playsSide(conflict[key]?.actorUuid, actor));
    if (!side) continue;
    // side: the one this agent plays, so a player with an agent on each side is asked for the right one.
    const role = side === "predator" ? loc`Predator` : loc`Prey`,
      choosing = conflict.step === "strategies",
      sent = conflict[`${side}StrategySubmitted`] === true,
      ownChoice = sent ? ownSubmittedStrategy(id, side, conflict.round) : "",
      // Only this conflict's own prompt counts: another conflict's open prompt leaves this one its way back.
      open =
        choosing && !sent && !user?.isGM && !!(typeof promptOpen === "function" ? promptOpen(id, side) : promptOpen);
    const canAsk = choosing && !sent && !open && !user?.isGM;
    strips.push({
      id,
      side,
      heading: loc`${conflict.name} · ${typeName(conflict.type)} · round ${conflict.round} · Lead ${conflict.lead ?? "?"} · you are the ${role}`,
      compactHeading: loc`${conflict.name} · ${typeName(conflict.type)} · Round ${conflict.round} · Lead ${conflict.lead ?? "?"} · ${role}`,
      status: !choosing
        ? loc`Strategies revealed: the GC resolves this round.`
        : sent
          ? ownChoice
            ? loc`✓ Strategy sent: ${ownChoice}`
            : loc`✓ Strategy sent`
          : open
            ? loc`Your Strategy prompt is open.`
            : loc`Pending: choose your Strategy.`,
      shortStatus: canAsk ? loc`Strategy pending` : "",
      sent,
      promptOpen: open,
      // A player who closed the prompt asks the GC's client for it again; the GC chooses on their own screen.
      canAsk,
      cue: loc`Predator wins at Lead 0, Prey at Lead 10. Strategies stay secret until both are chosen.`,
      safety: conflict.type === "seduction" ? loc`Consenting adults only; dice never decide consent.` : ""
    });
  }
  return strips;
}

/** Ask the GC's client to send this player's Strategy prompt again. */
export const requestStrategyPrompt = (id, side = "") => askGC("conflictStrategy", { id, side });

// The GC's side loads with the GC's tools; a player's client only needs to know the request exists.
registerRelay("conflictStrategy", {
  run: (data, user) => import("./gc/conflicts.mjs").then(module => module.reaskStrategy(data, user))
});

// A Strategy chosen after the GC who asked stopped waiting: the GC who leads now locks it in, with no question put
// to them (the same checks as a choice made in time).
registerRelay("conflictStrategyChoice", {
  run: (data, user) => import("./gc/conflicts.mjs").then(module => module.lateStrategy(data, user))
});
setLateStrategySender(choice => askGC("conflictStrategyChoice", choice));

// A conflict moved on, or this player's Strategy prompt opened or closed: each open agent sheet redraws its strip.
let redraw = null;
globalThis.Hooks?.on?.("spycraft2.conflictsChanged", () => {
  if (redraw) return;
  redraw = setTimeout(() => {
    redraw = null;
    for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? [])
      if (app.rendered && app.document?.documentName === "Actor" && app.document.type === "agent") app.render(false);
  }, 50);
});
