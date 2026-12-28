/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Play's story-scene operations on the mission write path (docs/design/gc-console.md 4.3, 6.7, 11.2; workstream M,
 * #487). The rules are pure, in `closing.mjs` and `next-story-scene.mjs`; this file registers them and supplies what
 * only Foundry can do after the record is written.
 *
 * Operations:
 *   setRowState         { sceneId?, kind, key, state }   a row's state in a played story scene (default: the one played)
 *   setFaced            { keys, list? }   NPC rows met in a fight: Faced in the story scene being played
 *   setStorySceneNote   { sceneId, note } the GC's "What happened" line for a played story scene
 *   markRanDramatic     { sceneId, run }  a planned dramatic story scene made scripted dramatic after it began
 *   nextStoryScene      see `nextStorySceneChanges`; a dialog operation, digest from `nextStorySceneDigest(record, sceneState)`
 *   undoNextStoryScene  the data its Undo note kept
 *
 * Effects (each converges, so a repair may run it again):
 *   storyScenePeriod    starts the scene usage period unless it already moved, then writes the scene state
 *   storySceneRevert    puts the scene usage period and the scene state back
 *   storySceneMap       activates a map for the players
 *   storySceneClock     moves the game clock to an absolute time
 *   storySceneUndoNote  whispers the Undo note to the GCs, once
 *
 * `postMissionUndo(label, op, args)` leaves a note whose Undo button runs the named operation with those arguments;
 * other workstreams may use it for their own notes.
 */
import { countNoun, loc } from "../../../../i18n.mjs";
import { Refusal, refuse } from "../../../../error-notices.mjs";
import {
  getUsagePeriodReview,
  revertScenePeriod,
  scenePeriodRevert,
  startUsagePeriod
} from "../../../../services/periods.mjs";
import { gcDiceStatus, reviewUndoGCDice, spendGCDiceOnce } from "../../../../services/gc-dice.mjs";
import { GC_SPENDS } from "../../../../rules/gc/gc-spend.mjs";
import { damageSaveState } from "../../npc-damage-save.mjs";
import { npcIsSpecial } from "../../../../rules/gc/npc-state.mjs";
import { digestOf, missionOp, registerMissionEffect, registerMissionOp } from "../ops.mjs";
import { getCampaign, getMission, getSceneState } from "../../state.mjs";
import {
  actorRowKeys,
  facedChanges,
  missionRun,
  ranDramaticChanges,
  rowStateChanges,
  storySceneInPlay,
  storySceneNoteChanges
} from "./closing.mjs";
import { missionState } from "../record.mjs";
import { fightHandoff } from "./fight-handoff.mjs";
import { addHappenedChanges } from "./add-happened.mjs";
import {
  nextStorySceneChanged,
  nextStorySceneChanges,
  findUndoNote,
  missionUndoTrusted,
  clockMove,
  clockStepPlan,
  refundReceipt,
  nextStorySceneLines,
  droppedDramaticChanges,
  offeredMapLines,
  undoNextStorySceneChanges
} from "./next-story-scene.mjs";

const SYSTEM = "spycraft2";
const periods = () => game.settings.get(SYSTEM, "usagePeriods") ?? {};
export const dramaticCost = () => GC_SPENDS.find(spend => spend.id === "dramaticScene")?.cost ?? 4;
/** Dice in the GC's pool, or 0 before a session's pool is set up. */
export const gcDiceNow = () => {
  const status = gcDiceStatus();
  return status?.current === false ? 0 : Number(status?.value) || 0;
};
const esc = text => foundry.utils.escapeHTML(String(text ?? ""));

/** The digest of the lines a Next story scene dialog shows, the same on every client. */
/** Names of the standard NPCs, in the sidebar or on any map, whose accumulated damage a new story scene clears. */
export function carryingDamage() {
  // World actors, then every unlinked token's own actor (one pass each).
  const actors = [
    ...(game.actors ?? []),
    ...[...(game.scenes ?? [])].flatMap(scene =>
      [...(scene.tokens ?? [])].filter(token => !token.actorLink).map(token => token.actor)
    )
  ];
  return actors
    .filter(
      actor => actor?.type === "npc" && !npcIsSpecial(actor) && (damageSaveState(actor).track.accumulated ?? 0) > 0
    )
    .map(actor => actor.name);
}

// With the season's qualities, which the dramatic reward line reads from outside the record, and the NPCs whose
// damage the new scene clears (the dialog lists them).
export const nextStorySceneDigest = (record, sceneState) =>
  digestOf([
    ...nextStorySceneLines(record, sceneState),
    `season=${JSON.stringify(getCampaign().qualities ?? [])}`,
    `carrying=${[...carryingDamage()].sort().join("|")}`,
    `activeMap=${[...(game.scenes ?? [])].find(scene => scene.active)?.id ?? ""}`,
    ...offeredMapLines(record, id => game.scenes?.get(id)?.name ?? null),
    // The scene usage period the dialog was drawn in: another GC starting one meanwhile asks again, so confirming
    // never starts a second period (and resets scene resources twice).
    `period=${periods().scene ?? ""}`
  ]);

/** The scene usage period as an operation's arguments carry it. */
export const scenePeriodNow = () => {
  const now = periods();
  return { scene: now.scene ?? null, sceneSequence: now.sceneSequence ?? null };
};

/** Why a scene usage period cannot start now, or "". Asked before the operation, so nothing is half done. */
export const scenePeriodBlock = () =>
  getUsagePeriodReview().needsReview ? loc`Review the interrupted start before starting another scene or session.` : "";

/** The operations an Undo note may run. A note naming any other is not given a button. */
const UNDO_OPS = new Set(["undoNextStoryScene"]);

/** Let Undo notes run this operation too (for the workstream that registers it). */
export const allowMissionUndo = op => UNDO_OPS.add(String(op));

/** Chat flags are anyone's to write, so a note is run only when `missionUndoTrusted` says so. */
const trustedUndo = (message, note = message?.flags?.[SYSTEM]?.missionUndo) =>
  missionUndoTrusted({ note, authorIsGM: message?.author?.isGM === true }, UNDO_OPS);

/**
 * Leave an Undo note for a mission operation, whispered to every GC (any of them may press it). Its button runs
 * `missionOp(op, args)` and marks the note done.
 */
export async function postMissionUndo(label, op, args) {
  if (!UNDO_OPS.has(op)) throw new RangeError(`Not an Undo operation: ${op}`);
  const whisper = (ChatMessage.getWhisperRecipients?.("GM") ?? []).map(user => user.id);
  return ChatMessage.create({
    speaker: { alias: loc`Undo` },
    whisper: whisper.length ? whisper : [game.user.id],
    content: `<div class="spycraft2 chat-note sc2-undo-note"><p>${esc(label)}</p></div>`,
    flags: { [SYSTEM]: { missionUndo: { label, op, args, done: false } } }
  });
}

/** Press a mission Undo note. */
async function runMissionUndo(message) {
  const note = message.flags?.[SYSTEM]?.missionUndo;
  if (!note || note.done) return null;
  if (!game.user?.isGM || !trustedUndo(message, note)) return refuse(loc`That note cannot be undone from here.`);
  // Only a period the step claimed is reverted; a step that claimed none is taken back without one.
  if (note.args?.period?.after) {
    const { reason } = scenePeriodRevert(periods(), note.args.period);
    if (reason) return refuse(reason);
  }
  const result = await missionOp(note.op, note.args);
  if (!result.ok) return refuse(result.message ?? loc`That step could not be taken back.`);
  await message.update({ [`flags.${SYSTEM}.missionUndo.done`]: true });
  return result;
}

/** The Undo button on a mission note (the `renderChatMessageHTML` hook). */
function renderMissionUndo(message, html) {
  const note = message.flags?.[SYSTEM]?.missionUndo;
  if (!note || !game.user?.isGM || !trustedUndo(message, note)) return;
  const row = document.createElement("div");
  row.className = "spycraft2 roll-controls";
  if (note.done) {
    html.querySelector?.(".sc2-undo-note")?.classList.add("sc2-undone");
    const done = document.createElement("p");
    done.className = "hint";
    done.setAttribute("role", "status");
    done.textContent = loc`Undone.`;
    row.append(done);
  } else {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = loc`Undo`;
    button.addEventListener("click", async () => {
      button.disabled = true;
      let done = false;
      try {
        done = !!(await runMissionUndo(message))?.ok;
      } finally {
        // After a successful Undo the note redraws as "Undone."; until then the button stays off.
        if (!done) button.disabled = false;
      }
    });
    row.append(button);
  }
  (html.querySelector?.(".message-content") ?? html).append(row);
}

registerMissionOp("setRowState", {
  writes: ["mission"],
  apply: (current, args) => ({ record: rowStateChanges(current.record, args, current.sceneState) })
});
// "+ Add what happened here": a typed line becomes a row, listed in the story scene being played and counted there.
registerMissionOp("addHappenedHere", { writes: ["mission"], apply: addHappenedChanges });
registerMissionOp("setStorySceneNote", {
  writes: ["mission"],
  apply: (current, args) => ({ record: storySceneNoteChanges(current.record, args) })
});
registerMissionOp("markRanDramatic", {
  writes: ["mission"],
  apply: (current, args) => ({ record: ranDramaticChanges(current.record, args) ?? {} })
});
registerMissionOp("setFaced", {
  writes: ["mission"],
  apply: (current, args) => ({ record: facedChanges(current.record, args, current.sceneState) ?? {} })
});
registerMissionOp("nextStoryScene", {
  writes: ["mission", "sceneState"],
  digest: current => nextStorySceneDigest(current.record, current.sceneState),
  changed: nextStorySceneChanged,
  // A fight is read where the operation is applied, not only when the dialog opened.
  // An interrupted period start is refused here too, before anything is written (the dialog asked before opening).
  apply: (current, args) => {
    const blocked = scenePeriodBlock();
    if (blocked) throw new Refusal(blocked);
    return nextStorySceneChanges(
      { ...current, fight: !!game.combat, gcDice: gcDiceNow(), dramaticCost: dramaticCost() },
      args
    );
  }
});
registerMissionOp("undoNextStoryScene", {
  writes: ["mission", "sceneState"],
  // As Next story scene itself: never during a fight.
  apply: (current, args) => undoNextStorySceneChanges({ ...current, fight: !!game.combat }, args)
});

export async function startStoryPeriod({ before, sceneState }, tools) {
  // Written once: a repair that runs this step again must not wipe what a later step (a paid dramatic scene)
  // already wrote to the scene state. The later steps run only after this one has said it is done.
  const pending = tools.read().setting.pending;
  if (pending?.notes?.period) return;
  // Only while the period the dialog saw is still running: a repair after the start must not start another.
  // The Undo note may revert only a period this step started itself (`periodAfter`). Said before starting
  // (`periodStarting`): a repair that finds the very next period (sequence + 1) running takes it as this step's
  // (the start refuses if the counters moved after they were read); any other newer period is not claimed.
  let periodAfter = null;
  const now = periods();
  const unmoved = () => (periods().scene ?? null) === (before?.scene ?? null);
  if (unmoved()) {
    await tools.patchPending({ notes: { ...(pending?.notes ?? {}), periodStarting: true } });
    // Checked again after that write: another GC may have started a period meanwhile, and that one is not ours.
    if (unmoved()) {
      await startUsagePeriod("scene");
      periodAfter = periods().scene ?? null;
    } else
      await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), periodStarting: false } });
  } else if (
    pending?.notes?.periodStarting &&
    // A fresh world has no sequence yet: its first period is 1.
    now.sceneSequence === (Number.isSafeInteger(before?.sceneSequence) ? before.sceneSequence : 0) + 1
  )
    periodAfter = now.scene ?? null;
  // A newer period someone else started keeps its own scene state (its dramatic scene, its DC boosts); it only
  // learns which story scene is being played, so Play follows the record this operation already wrote. A scripted
  // dramatic story scene that so did not run dramatic loses its reward flag (converges: cleared once).
  if (periodAfter === null && sceneState?.dramatic) {
    const dropped = droppedDramaticChanges(
      tools.read().inPlayRecord,
      sceneState.storySceneId,
      getSceneState().dramatic === true
    );
    if (dropped) await tools.writeRecord(dropped);
  }
  await tools.world.setSetting(
    "sceneState",
    periodAfter !== null
      ? { dramatic: false, source: null, ...sceneState, dcBoosts: 0, scene: String(periods().scene ?? "initial") }
      : { ...getSceneState(), storySceneId: sceneState?.storySceneId ?? null }
  );
  await tools.patchPending({
    notes: { ...(tools.read().setting.pending?.notes ?? {}), period: true, periodAfter }
  });
}
registerMissionEffect("storyScenePeriod", startStoryPeriod);
registerMissionEffect("storySceneRevert", async ({ period, sceneState, undone = null }, tools) => {
  // Done once: a repair after a later step failed must not write the old scene state over a GC's changes since.
  const pending = tools.read().setting.pending;
  if (pending?.notes?.reverted) return;
  const now = String(periods().scene ?? "initial");
  if (period?.after && now === String(period.after)) await revertScenePeriod(period);
  // A newer period someone else started keeps its own scene state.
  else if (now !== String(period?.before?.scene ?? "initial")) {
    // A newer period keeps its own scene state, but not a pointer to the story scene this Undo took back.
    const current = getSceneState();
    if (undone && current.storySceneId === undone)
      await tools.world.setSetting("sceneState", { ...current, storySceneId: sceneState?.storySceneId ?? null });
    await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), reverted: true } });
    return;
  }
  await tools.world.setSetting("sceneState", sceneState ?? {});
  await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), reverted: true } });
});
export async function activateStoryMap({ sceneId, onlyFrom = null }, tools) {
  const map = game.scenes?.get(sceneId);
  const activeId = () => [...(game.scenes ?? [])].find(scene => scene.active)?.id ?? null;
  // Taking a step back: only while the map that step activated is still the active one, and once (`mapBack`), so a
  // repair after a later step failed never undoes a GC's own switch back to that map.
  if (onlyFrom) {
    if (tools.read().setting.pending?.notes?.mapBack) return;
    if (activeId() === onlyFrom && map && !map.active) await map.activate();
    await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), mapBack: true } });
    return;
  }
  // Going forward, the Undo note may put back only an activation this step made itself: said before activating
  // (`mapFrom`), confirmed after (`mapMoved`). A repair that finds the map already active without that
  // confirmation cannot tell whose activation it was, and claims none.
  const notes = { ...tools.read().setting.pending?.notes };
  if (notes.mapMoved || tools.read().setting.pending?.skipRest) return;
  if (notes.mapPending !== sceneId) {
    notes.mapPending = sceneId;
    await tools.patchPending({ notes });
  }
  if (!map)
    throw new Refusal(
      loc`The linked map is missing. Restore it and retry, or choose Skip the rest to keep the current map.`
    );
  if (map.active) {
    await tools.patchPending({ notes: { ...notes, mapFrom: null, mapMoved: true } });
    return;
  }
  // Read again just before activating, also on a repair: another GC may have activated a map since the last try.
  // If it changes again while that is written, whose map it was is unclear, and no origin is claimed.
  const from = activeId();
  if (notes.mapFrom !== from) await tools.patchPending({ notes: { ...notes, mapFrom: from } });
  if (activeId() !== from)
    await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), mapFrom: null } });
  try {
    await map.activate();
  } catch (error) {
    console.error(error);
    throw new Refusal(
      loc`Could not activate ${map.name}. Try again to switch maps without repeating the scene or clock changes.`
    );
  }
  if (!map.active) throw new Refusal(loc`Players did not switch maps. Retry activation.`);
  await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), mapMoved: true } });
}
registerMissionEffect("storySceneMap", activateStoryMap);
export async function moveStoryClock(args, tools) {
  const now = game.time.worldTime;
  if (args.back) {
    // Once (`clockBack`): a repair never moves the clock back a second time.
    if (tools.read().setting.pending?.notes?.clockBack) return;
    const by = clockMove(now, args);
    if (by) await game.time.advance(by);
    await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), clockBack: true } });
    return;
  }
  // Going forward, what this step itself moved is kept for the Undo note: time another GC advanced (the clock
  // already at or past the target) is not this step's to take back. Said before moving, and confirmed after, so a
  // repair never claims a move it cannot be sure was its own (`clockStepPlan`).
  const step = clockStepPlan(tools.read().setting.pending?.notes ?? {}, now, args);
  if (step.before) {
    await tools.patchPending({ notes: step.before });
    // Another GC moved the clock while the origin was being written: whose time is whose is unclear, so the clock
    // still goes to the target but no origin is claimed (Undo moves no clock).
    if (game.time.worldTime !== now) {
      const by = clockMove(game.time.worldTime, args);
      if (by) await game.time.advance(by);
      const notes = tools.read().setting.pending?.notes ?? {};
      await tools.patchPending({ notes: { ...notes, clockFrom: null, clockMoved: true } });
      return;
    }
  }
  // Worked out again just before moving, from where the clock stands.
  const by = step.by ? clockMove(game.time.worldTime, args) : 0;
  if (by) await game.time.advance(by);
  if (step.after)
    await tools.patchPending({ notes: { ...(tools.read().setting.pending?.notes ?? {}), ...step.after } });
}
registerMissionEffect("storySceneClock", moveStoryClock);
/**
 * Pay for a dramatic scene bought in the dialog (p.398). The debit and a receipt named for this step go in one pool
 * write (`spendGCDiceOnce`), so a repair that runs this again never charges twice; what was paid is kept on the
 * pending operation for the Undo note to refund exactly that.
 */
registerMissionEffect("storySceneDramatic", async ({ cost, stamp, session = null }, tools) => {
  const pending = tools.read().setting.pending;
  if (pending?.notes?.paid !== undefined) return;
  let receipt = null;
  // Only in the scene period this operation started: a repair after another scene began never charges the pool
  // for it or makes that scene dramatic. A receipt this step already wrote is kept, for Undo to refund.
  const ours = () =>
    pending?.notes?.periodAfter != null && String(periods().scene ?? "") === String(pending.notes.periodAfter);
  if (!ours()) {
    const old = (gcDiceStatus().spendReceipts ?? []).find?.(r => r.sourceUuid === `missionDramatic:${stamp}`);
    if (!old) ui.notifications.warn(loc`Another scene has begun since, so the dramatic scene was not paid for now.`);
    await tools.patchPending({
      notes: { ...(pending?.notes ?? {}), paid: old ? old.count : 0, paidSession: String(old?.session ?? "") }
    });
    return;
  }
  // A repair in a later play session never charges that session's pool for this one's purchase.
  const now = String(periods().session ?? "initial");
  if (session !== null && String(session) !== now) {
    ui.notifications.warn(loc`The story scene began in an earlier session; its dramatic scene was not paid for now.`);
    await tools.patchPending({ notes: { ...(pending?.notes ?? {}), paid: 0, paidSession: now } });
    return;
  }
  try {
    receipt = await spendGCDiceOnce({
      sourceUuid: `missionDramatic:${stamp}`,
      count: cost,
      session: session ?? now,
      scene: pending.notes.periodAfter,
      reason: loc`Dramatic scene, declared for ${cost} ${countNoun(cost, loc`GC action die`, loc`GC action dice`)}.`
    });
  } catch (error) {
    ui.notifications.warn(loc`The story scene began, but it was not made dramatic: use Spend dice to try again.`);
  }
  if (receipt) {
    if (ours()) await tools.world.setSetting("sceneState", { ...getSceneState(), dramatic: true, source: "spent" });
    // Said once, by the run that paid, while its scene is still the one running.
    if (receipt.fresh && ours())
      await ChatMessage.create({
        speaker: { alias: loc`Game Control` },
        content: `<b>${foundry.utils.escapeHTML(loc`Dramatic scene, declared for ${cost} ${countNoun(cost, loc`GC action die`, loc`GC action dice`)}.`)}</b><br>${foundry.utils.escapeHTML(loc`GC action dice explode on 1 and their maximum; up to 3 dice may boost one DC; opponents' Initiative Counts double, to 50 at most (p.424).`)}`
      });
  }
  const paidSession = String(receipt?.session ?? periods().session ?? "initial");
  await tools.patchPending({
    notes: { ...(pending?.notes ?? {}), paid: receipt ? receipt.count : 0, paidSession }
  });
});
/** Undo's refund of that purchase, once. */
registerMissionEffect("storySceneRefund", async ({ amount, label, stamp, session = null }, tools) => {
  const pending = tools.read().setting.pending;
  if (pending?.notes?.refunded || !(amount > 0)) return;
  // The dice went from the pool of the session that paid: a later session's pool is never topped up.
  const now = String(periods().session ?? "initial");
  if (session !== null && now !== String(session)) {
    ui.notifications.info(loc`The dramatic scene's dice were spent in an earlier session, so none are refunded.`);
    await tools.patchPending({ notes: { ...(pending?.notes ?? {}), refunded: true } });
    return;
  }
  // Credited with a receipt named for this step, in the same pool write: a repair finds the receipt, whatever
  // else changed the pool in between.
  const reason = loc`Undo: dramatic scene, ${label ?? loc`story scene`}`;
  await reviewUndoGCDice(refundReceipt({ stamp, amount, session: session ?? now, reason }));
  await tools.patchPending({ notes: { ...(pending?.notes ?? {}), refunded: true } });
});
registerMissionEffect(
  "storySceneUndoNote",
  async ({ label, undo, stamp, period, sceneState, mapAfter, clockAfter }, tools) => {
    const pending = tools.read().setting.pending;
    if (pending?.notes?.undo) return;
    // Posted already, by a run that stopped before it could say so: that note is this step's.
    const posted = findUndoNote(
      [...(game.messages ?? [])].map(message => ({
        id: message.id,
        note: message.flags?.[SYSTEM]?.missionUndo,
        authorIsGM: message.author?.isGM === true
      })),
      "undoNextStoryScene",
      stamp
    );
    if (posted) return tools.patchPending({ notes: { ...(pending?.notes ?? {}), undo: posted } });
    const message = await postMissionUndo(loc`Next story scene: ${label}`, "undoNextStoryScene", {
      undo,
      stamp,
      label,
      period: { before: period ?? {}, after: pending?.notes?.periodAfter ?? null },
      sceneState,
      // Only a map this step activated itself, put back to the one it moved from.
      mapId: pending?.notes?.mapMoved && pending.notes.mapFrom ? pending.notes.mapFrom : null,
      mapAfter: pending?.notes?.mapMoved && pending.notes.mapFrom ? mapAfter : null,
      // Only the time this step moved itself.
      clockTo: Number.isFinite(pending?.notes?.clockFrom) ? pending.notes.clockFrom : null,
      clockAfter,
      dramaticPaid: Number(pending?.notes?.paid) || 0,
      dramaticSession: pending?.notes?.paidSession ?? null
    });
    await tools.patchPending({ notes: { ...(pending?.notes ?? {}), undo: message?.id ?? true } });
  }
);

/** The antagonist rows of the mission in play that these actors stand for (by actor, token source or compendium source). */
function rowKeysOf(actors) {
  return actorRowKeys(
    getMission().antagonists,
    [...(actors ?? [])].filter(Boolean).map(actor => ({
      own: [actor.uuid, actor.isToken ? (actor.token?.baseActor?.uuid ?? actor.uuid) : actor.uuid],
      source: actor._stats?.compendiumSource ?? actor.token?.baseActor?._stats?.compendiumSource ?? null
    }))
  );
}
/** Mark NPCs met in a fight; nothing is sent when no row would change. */
/** How many NPCs are Faced as asked: all of them when nothing was left to change, 0 when the write failed. */
async function markFaced(actors, { list = false, sceneId, run, play } = {}) {
  const keys = rowKeysOf(actors);
  const record = getMission();
  // The run the caller saw: the queued write refuses in another one.
  const args = {
    keys,
    list,
    run: run ?? missionRun(record),
    ...(sceneId !== undefined ? { sceneId } : {}),
    ...(play !== undefined ? { play } : {})
  };
  if (!keys.length) return 0;
  let change;
  try {
    change = facedChanges(record, args, getSceneState());
  } catch {
    return 0;
  }
  if (!change) return missionState(record) === "active" ? keys.length : 0;
  const result = await missionOp("setFaced", args);
  return result.ok ? keys.length : 0;
}
// A placing names the story scene it read before joining, so a late write cannot credit another one.
// `sceneId` null (no story scene was being played) is kept as asked: the write never picks up a later one.
fightHandoff.faced = (actors, sceneId, run, play) =>
  markFaced(actors, { ...(sceneId !== undefined ? { sceneId } : {}), run, play });
// When the story scene the fight was in is no longer played, the NPCs are still marked met, but 0 is returned so
// the caller tells the GC that no story scene took them.
fightHandoff.added = async (actors, sceneId, run, play) => {
  const count = await markFaced(actors, { list: true, sceneId, run, play });
  return sceneId && !getMission()?.storyScenes?.[sceneId]?.played ? 0 : count;
};
// Only while the mission is in play: an ended mission still shows its last story scene, but a fight there credits none.
fightHandoff.scene = () =>
  missionState(getMission()) === "active" ? storySceneInPlay(getMission(), getSceneState()) : null;
// The mission run in play (record and start): a Faced write queued for one run is refused in another.
fightHandoff.run = () => (missionState(getMission()) === "active" ? missionRun(getMission()) : null);
/** The keys of these NPCs' rows not yet Faced in that story scene: what a placing would newly Face there. */
fightHandoff.notFaced = (actors, sceneId) => {
  const rows = getMission()?.storyScenes?.[sceneId]?.played?.rows ?? {};
  return rowKeysOf(actors).filter(key => rows[key] !== "faced");
};
/**
 * A placing's Undo: rows it Faced in that story scene go back to Not faced, only while they still read Faced there
 * (a later change is kept). Run before the placing's own antagonist row is taken away.
 */
// Which play of a story scene a placing happened in (`played.play`), for its Undo.
fightHandoff.play = sceneId => getMission()?.storyScenes?.[sceneId]?.played?.play ?? "";
fightHandoff.unface = async ({ sceneId, keys = [], run, play } = {}) => {
  const record = getMission();
  const rows = record?.storyScenes?.[sceneId]?.played?.rows ?? {};
  for (const key of keys.filter(key => rows[key] === "faced")) {
    const result = await missionOp("setRowState", {
      sceneId,
      kind: "antagonist",
      key,
      state: "notfaced",
      ...(run ? { run } : {}),
      ...(play !== undefined ? { play } : {})
    });
    if (!result.ok) ui.notifications.warn(result.message ?? loc`A Faced state was not put back.`);
  }
};

/**
 * After the GC dice tools made the scene scripted dramatic: the planned dramatic story scene being played ran dramatic.
 * A paid dramatic scene ("spent") never counts as the scripted one (p.398).
 */
export async function noteScriptedDramatic() {
  const record = getMission(),
    scene = getSceneState();
  const sceneId = storySceneInPlay(record, scene);
  if (!sceneId || scene.dramatic !== true || scene.source !== "scripted") return null;
  const args = { sceneId, run: missionRun(record) };
  if (!ranDramaticChanges(record, args)) return null;
  const result = await missionOp("markRanDramatic", args);
  return result.ok ? result : refuse(result.message ?? loc`The dramatic story scene could not be marked as run.`);
}

/** The chat hook for mission Undo notes. Called once in `init`. */
export function registerStorySceneOps() {
  Hooks.on("renderChatMessageHTML", renderMissionUndo);
}
