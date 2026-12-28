import { OperationJournal, createMemoryJournalStore, isLeadGC } from "../services/operation-journal.mjs";
import { sealGCAdjudicationSecret, readGCAdjudicationSecret } from "./gc/client-secrets.mjs";
import { queueResources } from "../services/transactions.mjs";
import { boxOf, wallCheck } from "./map.mjs";
import { escapeSquares } from "../rules/staged-blast.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { sameValues } from "../rules/equal.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { blastEffects } from "./blast-effects.mjs";
import { blastIncrementFeet } from "../rules/combat-actions.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";

export const rollLocal = async formula => (await new Roll(formula).evaluate()).total;
const pause = () => new Refusal(loc`The target or escape path changed. Review the frozen blast before continuing.`);
export function assertWriter() {
  if (!isLeadGC()) throw new Refusal(loc`The active GC resolves the blast.`);
}

export async function openBlast(message, frozen = null) {
  assertWriter();
  let sealed = message.flags.spycraft2.stagedBlast;
  let data;
  if (!sealed) {
    if (!frozen) throw pause();
    data = { frozen, plans: {}, journal: null };
    sealed = await sealGCAdjudicationSecret(foundry.utils.randomID(), data);
    if ((await readGCAdjudicationSecret(sealed)).status !== "ok") throw pause();
    await message.setFlag("spycraft2", "stagedBlast", sealed);
  } else {
    if (sealed.sealedBy !== game.user.id) throw pause();
    data = (await readGCAdjudicationSecret(sealed)).payload;
    if (!data) throw new Refusal(loc`Reopen the blast in the recording GC's browser profile.`);
  }
  const persist = async () => {
    assertWriter();
    if (!sameValues(message.flags.spycraft2.stagedBlast, sealed)) throw pause();
    await sealGCAdjudicationSecret(sealed.operationId, data);
  };
  const memory = createMemoryJournalStore(data.journal);
  const journal = new OperationJournal({
    store: {
      read: memory.read,
      async write(next, options) {
        data.journal = await memory.write(next, options);
        await persist();
        return data.journal;
      }
    }
  });
  return { data, journal, persist, message };
}

export function assertCurrentBlast(message, g) {
  const check = message.flags.spycraft2;
  if (
    check.superseded ||
    (check.effectiveTotal ?? message.rolls?.[0]?.total) !== g.rolled ||
    blastIncrementFeet(check.weaponQualities, currentCampaignRules().effects) !== g.increment ||
    canvas.scene.uuid !== g.scene ||
    canvas.grid.size !== g.size ||
    (canvas.grid.distance ?? 5) !== g.square
  )
    throw new Refusal(
      loc`The original blast result or increment changed during review. Review the card before applying it.`
    );
}

export function resolveToken(row) {
  const token = canvas.tokens.placeables.find(t => t.document.uuid === row.tokenUuid);
  if (!token?.actor || token.actor.uuid !== row.uuid) throw pause();
  return token;
}
const others = token => canvas.tokens.placeables.filter(t => t !== token).map(boxOf);
export function exits(geometry, row) {
  const token = resolveToken(row);
  if (
    actorUnableToAct(token.actor) ||
    token.document.combatant?.isDefeated ||
    ["held", "pinned", "immobilized", "stun", "paralyzed"].some(s => token.actor.statuses?.has(s))
  )
    return [];
  const rect = canvas.dimensions.sceneRect,
    scale = geometry.square / canvas.grid.size;
  const bounds = { x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
  return escapeSquares(geometry, row, {
    bounds,
    occupied: others(token),
    clear: (a, b) => wallCheck(a, b, "move").blocked === false
  });
}
const location = token => ({ x: token.document.x, y: token.document.y });
function snapshot(token, plan) {
  const actor = token.actor,
    values = {};
  for (const key of Object.keys(plan.patch)) {
    values[key] = structuredClone(foundry.utils.getProperty(actor, key) ?? null);
  }
  return {
    conditionId: plan.conditionId,
    uuid: actor.uuid,
    box: boxOf(token),
    position: location(token),
    values,
    effects: [...(actor.effects ?? [])].map(e => e.toObject())
  };
}
async function move(token, position) {
  await token.document.update(position, { animate: false });
  if (!sameValues(location(token), position)) throw new Refusal(loc`The token did not reach the chosen square.`);
}
async function restore(token, before, written = null) {
  const { actor } = token;
  if (!sameValues(before.position, location(token))) {
    const box = before.box;
    if (
      others(token).some(
        b =>
          b.elevation === box.elevation &&
          b.x < box.x + box.width &&
          box.x < b.x + b.width &&
          b.y < box.y + box.height &&
          box.y < b.y + b.height
      )
    )
      throw pause();
    await move(token, before.position);
  }
  const remove = [...(actor.effects ?? [])]
    .filter(
      e =>
        !before.effects.some(old => old._id === e.id) && e.flags?.spycraft2?.conditionOperation === before.conditionId
    )
    .map(e => e.id);
  if (remove.length) await actor.deleteEmbeddedDocuments("ActiveEffect", remove);
  const update = {};
  for (const [path, value] of Object.entries(before.values)) {
    if (
      written &&
      (!Object.hasOwn(written, path) || !sameValues(foundry.utils.getProperty(actor, path), written[path]))
    )
      continue;
    const key = path.startsWith("flags.spycraft2.") && value === null ? path.replace(/\.([^.]+)$/, ".-=$1") : path;
    update[key] = value;
  }
  if (Object.keys(update).length) await actor.update(update);
}

// Capture mutable health inputs before the first die, including totals used by a later secondary roll.
function planningState(actor) {
  const s = actor.system;
  return structuredClone({
    vitality: s.vitality?.value,
    wounds: s.wounds?.value,
    max: s.wounds?.max,
    track: s.damageTrack,
    ledger: s.accumulatedDamage,
    nonLethal: actor.flags?.spycraft2?.nonLethal,
    events: actor.flags?.spycraft2?.damageEvents,
    statuses: [...(actor.statuses ?? [])].sort(),
    saves: ["ref", "fort", "will"].map(k => s.saves?.[k]?.total ?? null)
  });
}

export async function settleTarget(session, index, destination, confirmTrapped = false) {
  const { data, journal, persist } = session,
    geometry = data.frozen,
    row = geometry.targets[index],
    id = `target-${index}`;
  const previous = await journal.get(id);
  if (!row.damage || (previous && (previous.state !== "declined" || previous.receipts?.length))) return;
  const token = resolveToken(row),
    actor = token.actor;
  return queueResources(
    [actor],
    async () => {
      const check = () => {
        assertWriter();
        assertCurrentBlast(session.message, geometry);
        if (
          resolveToken(row) !== token ||
          !sameValues(boxOf(token), row.box) ||
          canvas.scene.uuid !== geometry.scene ||
          canvas.grid.size !== geometry.size
        )
          throw pause();
      };
      check();
      const saved = data.plans[id];
      const moving = geometry.type === "explosive" && !row.cannotMove && (!saved || saved.plan.move);
      const available = moving ? exits(geometry, row) : [];
      const trapped = moving && !available.length && confirmTrapped;
      if (moving && !trapped && !available.some(d => sameValues(d, destination))) throw pause();
      if (saved && !sameValues(snapshot(token, saved.plan), saved.before)) throw pause();
      if (!saved || trapped) {
        const state = planningState(actor);
        // A retry may introduce a new save. Keep each die attached to its original purpose.
        data.evidence ??= {};
        const dice = (data.evidence[id] ??= []);
        const occurrences = new Map();
        const plan = await blastEffects(
          actor,
          trapped ? { ...row, cannotMove: true } : row,
          geometry,
          async (formula, purpose) => {
            const occurrence = occurrences.get(purpose) ?? 0;
            occurrences.set(purpose, occurrence + 1);
            const prior = dice.find(d => d.purpose === purpose && d.occurrence === occurrence && d.formula === formula);
            if (prior) return prior.total;
            const total = await rollLocal(formula);
            dice.push({ formula, purpose, occurrence, total });
            await persist();
            return total;
          }
        );
        check();
        if (!sameValues(planningState(actor), state)) throw pause();
        plan.conditionId = foundry.utils.randomID();
        data.plans[id] = {
          plan,
          before: snapshot(token, plan),
          trapped,
          priorReflex: saved?.plan.saves[0] ?? null
        };
        await persist();
      }
      const { plan, before } = data.plans[id];
      const guard = () => {
        check();
        if (!sameValues(snapshot(token, plan), before)) throw pause();
        if (plan.move && (!destination || !exits(geometry, row).some(d => sameValues(d, destination)))) throw pause();
      };
      guard();
      const commit = await journal.execute({
        operationId: id,
        eventId: id,
        kind: "blast",
        captureBefore: () => before,
        captureAfter: () => snapshot(token, plan),
        work: async ({ recordReceipt }) => {
          guard();
          let movedTo = null,
            written = {};
          try {
            if (plan.move) {
              const scale = geometry.size / geometry.square;
              movedTo = { x: destination.x * scale, y: destination.y * scale };
              await move(token, movedTo);
              assertCurrentBlast(session.message, geometry);
              const current = snapshot(token, plan);
              if (
                resolveToken(row) !== token ||
                !sameValues(current.values, before.values) ||
                !sameValues(current.effects, before.effects)
              )
                throw pause();
            }
            if (Object.keys(plan.patch).length) {
              await actor.update(plan.patch);
              written = plan.patch;
            }
            for (const [status, rounds] of Object.entries(plan.conditions)) {
              await setConditionStatus(actor, status, true, {
                duration: rounds ? { value: rounds, units: "rounds" } : null,
                quiet: true,
                operationId: plan.conditionId
              });
            }
          } catch (error) {
            const position = movedTo && sameValues(location(token), movedTo) ? before.position : location(token);
            await restore(token, { ...before, position }, written);
            delete data.plans[id];
            await persist();
            throw error;
          }
          await recordReceipt({ stepId: "settle", data: { ...plan, destination: plan.move ? destination : null } });
          return { index };
        }
      });
      if (commit.status !== "complete") throw pause();
      return commit.entry;
    },
    { throwBusy: true }
  );
}

export async function undoBlast(session, only = null) {
  const entries = Object.values((await session.journal.readAll()).entries)
    .filter(e => e.state === "complete" && (only === null || e.result.index === only))
    .sort((a, b) => b.commitOrder - a.commitOrder);
  for (const entry of entries) {
    assertWriter();
    const index = entry.result.index,
      token = resolveToken(session.data.frozen.targets[index]),
      plan = session.data.plans[entry.operationId].plan;
    const result = await queueResources([token.actor], () =>
      session.journal.undo(entry.operationId, {
        readCurrentState: () => snapshot(token, plan),
        applyRestore: async (_, before) => {
          await restore(token, before);
          if (!sameValues(snapshot(token, plan), before)) throw pause();
        }
      })
    );
    if (result?.status !== "undone") throw pause();
  }
}
