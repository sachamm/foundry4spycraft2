/**
 * What a Dramatic Conflict keeps from the table until its Strategies are revealed, and what a player may read.
 *
 * Foundry sends every world setting and every world document to every connected client, whatever its ownership: a
 * journal page nobody but the GC may open, a whisper and a user flag all reach a player's browser. So the picks a
 * round keeps hidden are never written to the world while they are hidden. The shared record carries only that a
 * side has chosen; the picks themselves stay in the GC's own browser until both are in and the round reveals them.
 */
const SIDES = ["predator", "prey"];

/** A round still choosing its Strategies: the only time a conflict holds anything back. */
export const conflictSealed = conflict => conflict?.step === "strategies" && !conflict.winner;

const sameSecret = (a, b) => {
  const plain = ({ token: _token, ...rest } = {}) => JSON.stringify(rest);
  return !!a && !!b && plain(a) === plain(b);
};

/**
 * Split a conflict into the record shared with every client and the picks this GC keeps.
 * @param {object} conflict the whole conflict, as the GC's tools read it
 * @param {object} options
 * @param {string} options.userId the GC saving it, named on the shared record as the holder of its picks
 * @param {object|null} options.held what this GC already keeps for the conflict; its token is kept while the picks are unchanged
 * @param {object|null} options.foreign the shared record's seal when another GC holds picks this one could not read
 * @param {Function} options.newToken makes a fresh token
 * @returns {{shared: object, secret: object|null}}
 */
export function splitConflict(conflict, { userId = "", held = null, foreign = null, newToken = () => "" } = {}) {
  const { sealed: _sealed, ...whole } = conflict ?? {};
  if (!conflictSealed(whole)) return { shared: whole, secret: null };
  const shared = { ...whole },
    picks = {};
  for (const side of SIDES) {
    const pick = whole[side]?.strategy;
    if (!pick) continue;
    picks[side] = pick;
    shared[side] = { ...whole[side], strategy: null };
  }
  if (whole.instinct && whole.instinct.round === whole.round) {
    picks.instinct = whole.instinct;
    shared.instinct = null;
  }
  if (!Object.keys(picks).length) {
    // Nothing of this GC's to keep: picks another GC holds stay marked, so a save from here does not drop them.
    if (foreign && foreign.round === whole.round) shared.sealed = foreign;
    return { shared, secret: null };
  }
  const secret = { round: whole.round, ...picks };
  secret.token = sameSecret(held, secret) && held.token ? held.token : newToken();
  shared.sealed = {
    by: userId,
    token: secret.token,
    round: whole.round,
    predator: !!picks.predator,
    prey: !!picks.prey,
    instinct: !!picks.instinct
  };
  return { shared, secret };
}

/** Whether the picks this GC keeps are the ones the shared record marks. */
export const holdsSecret = (shared, secret) =>
  !shared?.sealed || (!!secret && secret.token === shared.sealed.token && secret.round === shared.round);

/** The whole conflict again, for a GC who keeps its picks; without them, the conflict with nothing chosen yet. */
export function joinConflict(shared, secret = null) {
  const { sealed, ...whole } = shared ?? {};
  if (!sealed || !conflictSealed(whole) || !holdsSecret(shared, secret)) return whole;
  for (const side of SIDES) if (secret[side]) whole[side] = { ...whole[side], strategy: secret[side] };
  if (secret.instinct) whole.instinct = secret.instinct;
  return whole;
}

/**
 * The part of a conflict a player's sheet may show: never a pick, a guess, a rating or a feat.
 * @returns {object} type, name, round, lead, step, winner, each side's name and linked character, and whether each side has chosen
 */
export function publicConflict(shared = {}) {
  const side = key => ({
    name: String(shared[key]?.name ?? ""),
    actorUuid: shared[key]?.actorUuid || shared.chase?.[key] || null
  });
  const chosen = key => !!(shared.sealed?.[key] || shared[key]?.strategy);
  return {
    type: shared.type ?? "",
    name: String(shared.name ?? ""),
    round: Number(shared.round) || 0,
    lead: Number.isFinite(Number(shared.lead)) ? Number(shared.lead) : null,
    step: shared.step ?? "",
    winner: shared.winner ?? null,
    predator: side("predator"),
    prey: side("prey"),
    predatorStrategySubmitted: chosen("predator"),
    preyStrategySubmitted: chosen("prey")
  };
}
