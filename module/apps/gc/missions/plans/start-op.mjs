/**
 * The Start operation (GC Console plan v17, 4.2 "Transitions and crashes"): `startPlan` carried out on the lead GC,
 * in an order a crash can be repaired from by rolling forward. No Foundry here: `startOperation(host)` returns the
 * operation and its effects for the write path (`ops-core.mjs`), and `host` supplies what only a running world has.
 * `start-host.mjs` is the real host; tools/test-missions-start-op.mjs drives this file with a stand-in.
 *
 *   host = {
 *     world(current)           what `startPlan` reads beyond the write path's snapshot: { clock, agents, session,
 *                              gcDice, maps, viewedMap, timers, owed, readiness }
 *     period()                 the mission usage period running (a plain value, compared with ===)
 *     startPeriod()            start a new mission usage period; throws a Refusal when it will not
 *     periodKey()              the key rewards are booked under: the mission usage period running
 *     sessionKey(), sceneKey() the session and scene usage periods running
 *     now()                    the wall clock, for `startedAt` (read once, in `apply`)
 *     randomID()
 *     roll(formula)            evaluate a roll without a message: { total, json }
 *     agent(id)                { liquidationMissions, downtimeFrom, care: { [injuryId]: care } }, or null when gone
 *     writeAgent(id, change)   change = { liquidationMissions?, downtimeFrom?, care?: { [injuryId]: { healingTotal,
 *                              missions } } }; care is merged over what the agent holds now, healed worked out
 *                              from it; returns what it wrote ([path, value] pairs) or null when the agent is gone
 *     post(key, kind, data, start)   one chat message per key and start, made only if not posted yet
 *     adjustSessionDice()      the session's starting-dice adjustment, with its own Undo note (converges)
 *     changeGCDice(change)     under the pool's lock, write what change(pool) returns (null: nothing)
 *     setClock(date)           move the game clock's date (never world time)
 *     activateMap(sceneId)
 *     briefingPageId(journalId)   the mission's Briefing page as it is now, or null
 *     showBriefing(journalId, pageId)   show the Briefing page to every player (run again on a repair: shown again)
 *   }
 *
 * The steps, each safe to run again after a crash:
 *
 *   previous  the mission the setting held is mirrored to its journal before it is replaced
 *   period    the new mission usage period (not repeatable: passed over once the period moved)
 *   record    the journal's record becomes the setting's, Active, with the writes still to do in `pending.then`
 *             and the rest of the plan in `pending.plan`
 *   then      the season in force, the clock, the story scene in play, the first map, the Briefing shown
 *   rolls     every roll is evaluated without a message and stored, with each agent's before-values, in one write
 *   agents    per agent: the liquidation count, injury care and downtime anchor; a Marked for Death event into the
 *             record; then the agent's stored rolls are posted
 *   dice      the session's starting dice and the GC's pool
 *   notes     the start card, the two Undo notes and the GC's note
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { digestOf } from "../ops-core.mjs";
import { missionState } from "../record.mjs";
import { sizeGCDice } from "./start-dice.mjs";
import { agentWrite } from "./start-healing.mjs";
import { startConfirmedLines, startPlan, startRecord } from "./start.mjs";

const inPlayStates = ["active", "ended"];
const count = value => Math.max(0, Math.trunc(Number(value) || 0));

export function startOperation(host) {
  /** Everything `startPlan` reads, from the write path's snapshot and the host. */
  function worldOf(current, choices = {}) {
    const held = current.setting.missionId,
      heldState = held ? missionState(current.inPlayRecord) : "planned";
    return {
      ...host.world(current),
      journalId: current.journalId,
      name: current.name,
      seasons: current.seasons,
      campaign: current.campaign,
      // A deleted mission is not one the GC could start instead.
      missions: current.journals
        .filter(journal => !journal.deleted)
        .map(journal => ({
          id: journal.id,
          name: journal.name,
          state: missionState(journal.id === held ? current.inPlayRecord : journal.record),
          order: (journal.id === held ? current.inPlayRecord : journal.record)?.order ?? 0
        })),
      inPlay:
        held && inPlayStates.includes(heldState)
          ? { id: held, name: current.journals.find(journal => journal.id === held)?.name ?? "" }
          : null,
      choices
    };
  }
  /** What Start writes on one agent, from the entry the rolls step stored. */
  const changeOf = entry => ({
    ...(entry.liquidation ? { liquidationMissions: entry.liquidation.missions } : {}),
    ...(entry.anchor ? { downtimeFrom: entry.anchor } : {}),
    ...(Object.keys(entry.care).length
      ? {
          care: Object.fromEntries(
            Object.entries(entry.care).map(([injuryId, care]) => [
              injuryId,
              { healingTotal: care.healingTotal, missions: care.missions }
            ])
          )
        }
      : {})
  });
  /**
   * Write one agent: what goes on them is decided here, from the agent as they are now (`agentWrite`), and the
   * host only applies it. Returns `{ write, wrote }` (what was decided, and the host's account of what it wrote
   * for the Undo notes), or null when the agent is gone.
   */
  async function writeAgent(id, entry) {
    const live = host.agent(id);
    if (!live) return null;
    const write = agentWrite(live, changeOf(entry), entry.before),
      wrote = await host.writeAgent(id, write);
    return wrote === null ? null : { write, wrote };
  }
  /** An agent's Marked for Death event on the record, once: an earlier copy for the same agent is replaced. */
  async function writeEvent(tools, id, entry, write) {
    if (!entry?.event) return;
    const events = tools.read().record?.scriptedEvents ?? [];
    // No event when the liquidation count was left as someone else set it: the roll was against a stale target. An
    // earlier pass that saved this start's event before it stopped is taken back (the same key).
    if (!("liquidationMissions" in (write ?? {}))) {
      if (events.some(event => event?.key === entry.event.key))
        await tools.writeRecord({ scriptedEvents: events.filter(event => event?.key !== entry.event.key) });
      return;
    }
    await tools.writeRecord({
      scriptedEvents: [...events.filter(event => !(event?.source === "liquidation" && event.actor === id)), entry.event]
    });
  }
  const startShownDigest = (current, choices = {}) =>
    digestOf(startConfirmedLines(current.record, worldOf(current, choices ?? {})));
  const pendingOf = state => state.setting.pending ?? {};
  /** Whether the plan is still the one the GC confirmed (`pending.confirmed`, stored as Start began). */
  const stillConfirmed = state => {
    const pending = pendingOf(state);
    return (
      !pending.confirmed ||
      (Boolean(state.record) &&
        digestOf(startConfirmedLines(state.record, worldOf(state, pending.choices))) === pending.confirmed)
    );
  };
  const effectsOf = tools => tools.read().setting.pending.effects;
  /** One message per key and start (`start` names this start, so a repair finds what it already posted). */
  const post = (state, key, kind, data) =>
    host.post(key, kind, data, `${state.journalId}:${pendingOf(state).startedAt}`);

  const steps = [
    {
      id: "previous",
      idempotent: true,
      done: state => !state.setting.missionId || state.setting.missionId === state.journalId,
      run: (state, tools) => tools.mirror()
    },
    {
      id: "period",
      done: state => host.period() !== pendingOf(state).beforePeriod,
      async run(state, tools) {
        // Checked before the period moves, so a start resumed after its preview changed is given up with nothing
        // changed: once-per-mission abilities are not refreshed for a mission that does not start.
        if (!stillConfirmed(state))
          await tools.abandon(
            loc`${state.name} did not start; nothing changed. What its preview showed changed as it began. Look again, then start.`
          );
        try {
          await host.startPeriod();
        } catch (error) {
          if (!(error instanceof Refusal) && error?.name !== "Refusal") throw error;
          await tools.abandon(loc`${state.name} did not start; nothing changed. ${error.message}`);
        }
      }
    },
    {
      id: "record",
      done: state => state.setting.missionId === state.journalId && missionState(state.record) === "active",
      async run(state, tools) {
        const pending = pendingOf(state),
          record = state.record;
        if (!record) await tools.abandon(loc`That mission's journal is gone, so it did not start.`);
        const plan = startPlan(record, worldOf(state, pending.choices));
        if (plan.status !== "ready") await tools.abandon(plan.message);
        // The plan is worked out again here, where the period is known. It must still be the one the GC confirmed.
        // The period step checked that before the period moved; a change after it (a start stopped between the two
        // steps and resumed later) is the one case left, and its message says the period has already begun.
        if (!stillConfirmed(state))
          await tools.abandon(
            loc`${state.name} did not start: its preview changed as it began. Once-per-mission abilities were already refreshed. Look again, then start.`
          );
        const orders = [state.inPlayRecord, ...state.journals.map(journal => journal.record)].map(entry =>
          count(entry?.playedOrder)
        );
        const full = {
          ...record,
          ...startRecord(plan, record, {
            startedAt: pending.startedAt,
            periodKey: host.periodKey(),
            playedOrder: Math.max(0, ...orders) + 1,
            session: host.sessionKey()
          })
        };
        await tools.adopt(state.journalId, full, {
          then: [
            ...(plan.campaign ? [{ setting: "campaign", patch: plan.campaign }] : []),
            ...(plan.clockTo ? [{ effect: "startClock", args: { to: plan.clockTo } }] : []),
            { setting: "sceneState", patch: { ...plan.sceneState, scene: host.sceneKey() } },
            ...(plan.mapId ? [{ effect: "startMap", args: { sceneId: plan.mapId } }] : []),
            ...(plan.briefingPageId
              ? [{ effect: "startBriefing", args: { journalId: state.journalId, pageId: plan.briefingPageId } }]
              : [])
          ],
          plan: {
            name: plan.name,
            caliber: record.caliber,
            threat: plan.threat,
            team: plan.team,
            clock: plan.clockTo ? { from: host.world(state).clock ?? null, to: plan.clockTo } : null,
            liquidation: plan.liquidation,
            healing: plan.healing,
            sessionDice: plan.sessionDice,
            gcDiceSet: plan.gcDiceSet ?? null
          }
        });
      }
    },
    { id: "then", idempotent: true, run: (state, tools) => tools.doThen() },
    {
      id: "rolls",
      done: state => Boolean(pendingOf(state).effects),
      async run(state, tools) {
        const plan = pendingOf(state).plan,
          agents = {};
        // Nothing adopted (the step before was skipped): nothing to roll.
        if (!plan) return;
        const entryFor = (id, name) =>
          (agents[id] ??= { name, before: host.agent(id), liquidation: null, care: {}, anchor: null, event: null });
        for (const row of plan.liquidation) {
          const entry = entryFor(row.id, row.name);
          entry.liquidation = { before: row.before, missions: row.missions, target: row.target, roll: null };
          // The count the plan worked from is the one "before": a correction made between the plan and this step is
          // then a count changed since, which the write leaves as it is (see `agentWrite`).
          if (entry.before) entry.before = { ...entry.before, liquidationMissions: row.before };
          if (row.target === null) continue;
          const roll = await host.roll("1d20");
          entry.liquidation.roll = roll;
          entry.liquidation.marked = roll.total <= row.target;
          if (entry.liquidation.marked)
            entry.event = {
              key: host.randomID(),
              id: "marked-for-death",
              name: loc`Marked for Death: ${row.name}`,
              actor: row.id,
              source: "liquidation"
            };
        }
        for (const row of plan.healing) {
          // A row the preview shows with nothing to write (a tick left clear, an anchor already counted) gets no entry:
          // Start does not touch that agent, so no note may call them skipped or unfinished.
          if (!row.anchorTo && !row.injuries.length) continue;
          const entry = entryFor(row.id, row.name);
          // The downtime day the plan counted from is the one "before": had someone moved it between the plan and
          // this step, the write sees a day changed since and leaves the agent's healing alone (see `agentWrite`).
          if (entry.before) entry.before = { ...entry.before, downtimeFrom: row.anchor ?? null };
          if (row.anchorTo) entry.anchor = row.anchorTo;
          for (const injury of row.injuries) {
            // A healing time rolled since the preview was drawn stands: it is never rolled twice.
            const held = entry.before?.care?.[injury.id]?.healingTotal,
              known = injury.total ?? (Number.isSafeInteger(held) ? held : null),
              roll = known === null ? await host.roll(injury.formula) : null;
            // The count the plan worked from is the one "before", as for liquidation: a count someone set between
            // the plan and this step is then a count changed since, and the write leaves it (see `agentWrite`).
            const from = Number.isSafeInteger(injury.missionsBefore)
              ? injury.missionsBefore
              : count(entry.before?.care?.[injury.id]?.missions);
            if (entry.before) {
              const care = entry.before.care ?? {};
              entry.before = {
                ...entry.before,
                care: { ...care, [injury.id]: { ...(care[injury.id] ?? {}), missions: from } }
              };
            }
            entry.care[injury.id] = {
              name: injury.name,
              healingTotal: known ?? roll.total,
              missions: from + injury.steps,
              steps: injury.steps,
              roll
            };
          }
        }
        await tools.patchPending({
          effects: { agents, done: [], posted: [], skipped: [], current: null, wrote: {}, applied: {} }
        });
      }
    },
    {
      id: "agents",
      async run(state, tools) {
        const plan = pendingOf(state).plan;
        // No rolls stored (that step was skipped): no agent to write.
        if (!plan || !effectsOf(tools)) return;
        const setAside = async (id, name) => {
          const now = effectsOf(tools);
          await post(state, `gone:${id}`, "agentSkipped", { name, mission: plan.name });
          await tools.patchPending({
            effects: {
              ...now,
              done: [...new Set([...now.done, id])],
              skipped: [...new Set([...now.skipped, id])],
              current: null
            }
          });
        };
        for (const [id, entry] of Object.entries(effectsOf(tools).agents)) {
          if (!effectsOf(tools).done.includes(id)) {
            await tools.patchPending({ effects: { ...effectsOf(tools), current: id } });
            const made = await writeAgent(id, entry);
            if (made === null) {
              await setAside(id, entry.name);
              continue;
            }
            await writeEvent(tools, id, entry, made.write);
            const now = effectsOf(tools);
            // `current` stays on the agent until their roll messages are out, so a skip can find them.
            await tools.patchPending({
              effects: {
                ...now,
                done: [...now.done, id],
                wrote: { ...now.wrote, [id]: made.wrote },
                applied: { ...now.applied, [id]: made.write }
              }
            });
          }
          const now = effectsOf(tools);
          if (now.posted.includes(id) || now.skipped.includes(id)) continue;
          // The liquidation roll is announced only when its count went on the agent, as with healing times below.
          if (entry.liquidation?.roll && "liquidationMissions" in (now.applied?.[id] ?? {}))
            await post(state, `liquidation:${id}`, "liquidation", { name: entry.name, ...entry.liquidation });
          // A roll is announced only when its result is the healing time that went on the agent: one that someone
          // recorded since the roll stands instead (see `agentWrite`).
          const applied = now.applied?.[id]?.care ?? {};
          for (const [injuryId, care] of Object.entries(entry.care))
            if (care.roll && applied[injuryId]?.healingTotal === care.healingTotal)
              await post(state, `healingTime:${id}:${injuryId}`, "healingTime", {
                actorId: id,
                name: entry.name,
                injury: care.name,
                roll: care.roll
              });
          await tools.patchPending({
            effects: { ...effectsOf(tools), posted: [...effectsOf(tools).posted, id], current: null }
          });
        }
      },
      /** Skip this agent: the one being written when the step failed is set aside, with a chat line. */
      async skip(state, tools) {
        const now = effectsOf(tools),
          id = now?.current;
        if (!id) return;
        // Written already, and it is a roll message that will not post: the message is given up, the agent stays
        // written and on the Undo notes, and the GC's note says which roll went unannounced.
        if (now.done.includes(id) && !now.skipped.includes(id)) {
          await tools.patchPending({
            effects: { ...now, posted: [...now.posted, id], unposted: [...(now.unposted ?? []), id], current: null }
          });
          return;
        }
        // The agent may have been written before the step stopped (a later write failed). The write is made again,
        // which changes nothing then and reports what it wrote: the agent counts as written, so the Undo notes
        // cover them. Only an agent that still cannot be written is set aside.
        const entry = now.agents[id],
          made = await Promise.resolve(entry ? writeAgent(id, entry) : null).catch(() => null);
        if (made) {
          // Their Marked for Death event goes on the record as in the plain run. If that is the write that keeps
          // failing, the agent is still kept and the GC's note says the event has to be added by hand.
          const lost = await writeEvent(tools, id, entry, made.write).then(
            () => false,
            () => true
          );
          const after = effectsOf(tools);
          await tools.patchPending({
            effects: {
              ...after,
              done: [...after.done, id],
              wrote: { ...after.wrote, [id]: made.wrote },
              applied: { ...after.applied, [id]: made.write },
              ...(lost ? { lostEvents: [...(after.lostEvents ?? []), id] } : {})
            }
          });
          return;
        }
        await post(state, `gone:${id}`, "agentSkipped", {
          name: now.agents[id]?.name ?? "",
          mission: pendingOf(state).plan.name
        });
        await tools.patchPending({
          effects: { ...now, done: [...now.done, id], skipped: [...now.skipped, id], current: null }
        });
      }
    },
    {
      id: "dice",
      idempotent: true,
      async run(state) {
        const plan = pendingOf(state).plan;
        // "Skip the rest" before the record was adopted leaves no plan: nothing started, so nothing is sized.
        if (!plan) return;
        if (plan.sessionDice) await host.adjustSessionDice();
        // Unticked in the preview: the GC's pool is left exactly as it is.
        if (plan.gcDiceSet === "keep" || !host.world(state).gcDice?.current) return;
        // Sized from the pool as it is under its lock, so a die spent or awarded meanwhile is kept. A figure the GC
        // typed is the pool's new value instead, written once: the pool keeps which Start wrote it (`startSet`), so a
        // repair that runs this step again never puts it back over a die spent or awarded since.
        const pending = pendingOf(state),
          mark = `${pending.journalId ?? ""}:${pending.confirmed ?? ""}`;
        await host.changeGCDice(pool => {
          const typed = Number.isSafeInteger(plan.gcDiceSet) && plan.gcDiceSet >= 0 ? plan.gcDiceSet : null;
          if (typed !== null && pool.startSet === mark) return null;
          const sized =
            typed === null
              ? sizeGCDice(pool, plan.caliber)
              : { value: typed, caliber: plan.caliber, caliberShortfall: 0 };
          return sized.value !== pool.value ||
            sized.caliber !== pool.caliber ||
            sized.caliberShortfall !== count(pool.caliberShortfall) ||
            typed !== null
            ? {
                value: sized.value,
                caliber: sized.caliber,
                caliberShortfall: sized.caliberShortfall,
                ...(typed !== null ? { startSet: mark } : {})
              }
            : null;
        });
      }
    },
    {
      id: "notes",
      idempotent: true,
      async run(state) {
        const pending = pendingOf(state),
          plan = pending.plan,
          effects = pending.effects ?? { agents: {}, skipped: [], wrote: {} };
        // No plan: the rest was skipped before the mission started, so there is nothing to announce.
        if (!plan) return;
        const written = Object.entries(effects.agents)
          .filter(([id]) => effects.wrote?.[id] && !effects.skipped.includes(id))
          .map(([id, entry]) => ({ id, ...entry, wrote: effects.wrote[id] }));
        await post(state, "card", "card", {
          name: plan.name,
          caliber: plan.caliber,
          threat: plan.threat,
          team: plan.team,
          clock: plan.clock,
          record: state.record
        });
        // An Undo note covers what went on the agents, which can be less than was planned: an agent whose every
        // change was kept as someone else left it is on no note, and a note with nobody on it is not posted.
        const appliedTo = entry => effects.applied?.[entry.id] ?? {},
          liquidation = written.filter(entry => "liquidationMissions" in appliedTo(entry)),
          healing = written.filter(
            entry => Object.keys(appliedTo(entry).care ?? {}).length || appliedTo(entry).downtimeFrom
          );
        if (liquidation.length) await post(state, "undoLiquidation", "undoLiquidation", { agents: liquidation });
        if (healing.length) await post(state, "undoHealing", "undoHealing", { agents: healing });
        // Start touched no agent: the GC's note would hold its heading alone, so there is none.
        if (Object.keys(effects.agents).length)
          await post(state, "gcNote", "gcNote", {
            name: plan.name,
            agents: Object.entries(effects.agents).map(([id, entry]) => ({
              id,
              ...entry,
              skipped: effects.skipped.includes(id),
              // "Skip the rest" passed over the agents step: an agent it never finished may be partly written (a write
              // that landed before the step stopped), so the note asks the GC to look rather than guess.
              unfinished: !(effects.done ?? []).includes(id),
              // What went on the agent, which can be less than was planned.
              applied: effects.applied?.[id] ?? null,
              unposted: (effects.unposted ?? []).includes(id),
              lostEvent: (effects.lostEvents ?? []).includes(id)
            })),
            undoLiquidation: liquidation.length > 0,
            undoHealing: healing.length > 0
          });
      }
    }
  ];

  const def = {
    // Named in the write path's "stopped at step N of M" dialog.
    label: () => loc`Start`,
    writes: ["mission", "journal", "sceneState", "campaign"],
    adopts: true,
    steps,
    // The lines the GC saw with the ticks they set: a change in the world that alters any of them, whatever the
    // ticks, refuses with the fresh digest. The dialog redraws on every tick, so its digest follows its ticks.
    digest: (current, args = {}) => startShownDigest(current, args.choices),
    changed: () => loc`Something the Start preview shows changed while it was open. Look again, then start.`,
    apply(current, args = {}) {
      if (!current.record || !current.journalId) throw new Refusal(loc`That mission's journal is gone.`);
      const plan = startPlan(current.record, worldOf(current, args.choices ?? {}));
      if (plan.status !== "ready") throw new Refusal(plan.message);
      // The mission the setting still holds keeps the period it was played in, so it can be settled late.
      const held = current.setting.missionId,
        stamp = held && held !== current.journalId && current.inPlayRecord?.periodKey == null;
      return {
        ...(stamp ? { journals: { [held]: { record: { periodKey: host.periodKey() } } } } : {}),
        pending: {
          beforePeriod: host.period(),
          choices: args.choices ?? {},
          startedAt: host.now(),
          confirmed: digestOf(startConfirmedLines(current.record, worldOf(current, args.choices ?? {})))
        },
        result: { journalId: current.journalId }
      };
    }
  };
  const effects = {
    startClock: ({ to }) => host.setClock(to),
    startMap: ({ sceneId }) => host.activateMap(sceneId),
    // A repair runs this again, so the page is shown only while it is still the mission's Briefing: a page the GC
    // has since made something else (private notes) is never shared on the strength of the old confirm. The GC can
    // still show the new Briefing by hand.
    startBriefing: async ({ journalId, pageId }) => {
      if (host.briefingPageId(journalId) === pageId) await host.showBriefing(journalId, pageId);
    }
  };
  return { def, effects, worldOf, startShownDigest };
}
