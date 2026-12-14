/**
 * Finding chat messages by what the system recorded on them. Workflows post a card carrying a receipt, and after
 * a failure look for that card to learn whether the post went through; these are the shared forms of that search.
 */

/**
 * The first message in the log that an actor posted with a given receipt: `flags.spycraft2[key].id === id`.
 * @param {{uuid: string}} actor
 * @param {string} key  The record's name in the message's spycraft2 flags, such as "finalAttack"
 * @param {string} id   The receipt id
 */
export function postedReceipt(actor, key, id) {
  const messages = globalThis.game?.messages;
  const carries = message => {
    const flags = message.flags?.spycraft2;
    return flags?.actorUuid === actor.uuid && flags[key]?.id === id;
  };
  // Foundry's collection searches itself without being copied into an array first.
  return typeof messages?.find === "function" ? messages.find(carries) : [...(messages ?? [])].find(carries);
}

/** Spycraft check flags for every posted chat message, avoiding an intermediate array copy of game.messages. */
export function postedCheckFlags() {
  const out = [];
  for (const m of globalThis.game?.messages ?? []) {
    const flags = m.flags?.spycraft2;
    if (flags) out.push(flags);
  }
  return out;
}

/** Return the documents in a Foundry collection, Map, or plain array as an array. */
export function collectionValues(collection) {
  if (Array.isArray(collection?.contents)) return collection.contents;
  if (typeof collection?.values === "function") return [...collection.values()];
  return Array.isArray(collection) ? collection : [];
}

/** Every actor currently loaded in game.actors as an array. */
export const worldActors = () => collectionValues(globalThis.game?.actors);

/**
 * Run a leased workflow that posts a receipt message, settling on both success and failure so an already-posted
 * receipt is reconciled instead of lost, and always releasing the lease in finally.
 */
export async function settleLeasedAttempt({ perform, lease, receiptOf, posted, settle, reviewMessage, onFinally }) {
  try {
    const result = await perform(lease);
    const receipt = (receiptOf ? receiptOf(result) : null) ?? posted();
    await settle(receipt);
    return receipt ?? result;
  } catch (error) {
    const receipt = posted();
    try {
      await settle(receipt);
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], reviewMessage, { cause: cleanup });
    }
    if (receipt) return receipt;
    throw error;
  } finally {
    onFinally?.();
  }
}
