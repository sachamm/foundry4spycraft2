/**
 * Upkeep of each agent's `flags.spycraft2.pendingMissionReports` (player-experience.md 8.2), on the lead GC's
 * client. The rule is plans/pending-reports.mjs; this file reads the world and writes what differs.
 *
 * The map is derived, never edited: whenever a mission, its journal or an agent's settlements change, every agent's
 * map is worked out again and only the entries that differ are written. So a report posted, a settlement (also one
 * of 0 XP), Won't settle and its Undo, Resume, Make Planned and a deleted journal all reach the players' sheets the
 * same way, and a missed event is put right by the next one or by the GC's next start.
 *
 *   registerPendingReportSync()   called once from gm-bootstrap.mjs
 *   syncPendingReports()          work the maps out now (resolves once written)
 */
import { isLeadGM } from "../../../../../writers.mjs";
import { deletionEntry } from "../../../../../rules/record-patch.mjs";
import { missionJournals, missionRecordOf } from "../../access.mjs";
import { projectedReports, reportChanges, requestCarry } from "../../plans/pending-reports.mjs";
import { runningPeriod } from "./ops.mjs";
import { adoptSettleRequest, settlePromptClosedHere, settlePromptOpen } from "./settle-request.mjs";

const SYSTEM = "spycraft2";
const PATH = `flags.${SYSTEM}.pendingMissionReports`;

/** The world's missions as the rule takes them. A journal in Deleted missions is left out, so its entries go. */
function worldMissions() {
  const held = game.settings.get(SYSTEM, "mission")?.missionId ?? null;
  return missionJournals().flatMap(journal => {
    const record = missionRecordOf(journal);
    return record ? [{ journalId: journal.id, name: journal.name, record, held: journal.id === held }] : [];
  });
}

/**
 * Whether a request's mark stays on the lead's pass: its prompt is open here, another connected GC holds it, or its
 * GC has left (or this one reloaded) and the prompt is opened here now, so the player is not left with a control
 * that went back to "Settle XP" unanswered (#613).
 */
function requestStands(actor, key, entry) {
  if (settlePromptOpen(actor.id, key)) return true;
  const carry = requestCarry(entry, {
    me: String(game.user?.id ?? ""),
    activeGC: id => game.users?.get(id)?.active === true && game.users.get(id).isGM === true,
    closedHere: settlePromptClosedHere(actor.id, key, entry?.requestedAt)
  });
  return carry === "keep" || (carry === "adopt" && adoptSettleRequest(actor, key, entry));
}

/** The update that makes one agent's stored map read as it should, or null when it already does. */
export function reportPatch(actor, missions, running) {
  const current = actor.flags?.[SYSTEM]?.pendingMissionReports ?? {},
    wanted = projectedReports(
      missions,
      { id: actor.id, rewards: actor.system?.missionXPRewards ?? {} },
      { current, running, open: (key, entry) => requestStands(actor, key, entry) }
    ),
    changes = reportChanges(current, wanted);
  if (!changes) return null;
  const patch = {};
  for (const [key, entry] of Object.entries(changes.set)) {
    // Field by field, so an update merges into the entry; a request mark that is over is taken off by name.
    // Only what differs is written: a request taken over in this pass has a newer mark on its way already.
    for (const [field, value] of Object.entries(entry))
      if ((current[key]?.[field] ?? null) !== (value ?? null)) patch[`${PATH}.${key}.${field}`] = value;
    if (current[key])
      for (const field of ["requestedAt", "requestedBy", "requestedOf"])
        if (current[key][field] != null && entry[field] == null) {
          const [mark, gone] = deletionEntry(`${PATH}.${key}.${field}`);
          patch[mark] = gone;
        }
  }
  for (const key of changes.remove) {
    const [mark, gone] = deletionEntry(`${PATH}.${key}`);
    patch[mark] = gone;
  }
  return patch;
}

let running = null,
  again = false;

/** Work every agent's map out again and write what differs. Calls made meanwhile share one further pass. */
export function syncPendingReports() {
  if (!isLeadGM()) return Promise.resolve(0);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let written = 0;
    do {
      again = false;
      const missions = worldMissions(),
        period = runningPeriod();
      for (const actor of game.actors ?? []) {
        if (actor.type !== "agent" || actor.system?.companionOf?.ownerUuid) continue;
        const patch = reportPatch(actor, missions, period);
        if (!patch) continue;
        try {
          await actor.update(patch);
          written += 1;
        } catch (error) {
          console.warn("spycraft2 | pending mission reports were not updated", actor.name, error);
        }
      }
    } while (again);
    return written;
  })().finally(() => (running = null));
  return running;
}

let timer = null;
const later = () => {
  if (!isLeadGM()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncPendingReports().catch(error => console.warn("spycraft2 |", error)), 150);
};

export function registerPendingReportSync() {
  for (const hook of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry", "createActor"])
    Hooks.on(hook, later);
  // Only a settlement changes what an agent owes: this file's own flag writes do not start another pass.
  Hooks.on("updateActor", (actor, changed) => {
    if (changed?.system && "missionXPRewards" in changed.system) later();
  });
  for (const hook of ["createSetting", "updateSetting"])
    Hooks.on(hook, setting => {
      if ([`${SYSTEM}.mission`, `${SYSTEM}.usagePeriods`].includes(setting?.key)) later();
    });
  // The GC's prompt closed without a settlement, or another GC left and this one now leads: a request that GC
  // still held is taken over here.
  Hooks.on("spycraft2.settlePromptClosed", later);
  Hooks.on("userConnected", later);
  if (game.ready) later();
  else Hooks.once("ready", later);
}
