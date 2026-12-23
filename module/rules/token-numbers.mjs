/**
 * One number per token for characters that share a name, the same in every list, card and request. A token keeps its
 * number for as long as it is on the scene: the GC's client writes it onto each token once a name is shared, so a
 * token added or removed later never renumbers the others. Until that is written, the number is worked out the same
 * way the GC's client will write it: the numbers after the highest one kept, in the order the tokens were placed.
 */

const SCOPE = "spycraft2";
const KEY = "tokenNumber";
const NAME_KEY = "tokenNumberName";

/** The token document behind an actor, a combatant or a token, or null. */
function tokenOf(thing) {
  if (!thing) return null;
  if (thing.documentName === "Token") return thing;
  if (thing.token?.documentName === "Token") return thing.token;
  if (thing.token?.document?.documentName === "Token") return thing.token.document;
  if (thing.parent?.documentName === "Token") return thing.parent;
  return null;
}

/** A token's kept number, only while it still bears the name it was numbered under: a renamed token starts afresh. */
const stored = token => {
  const flags = token?.flags?.[SCOPE] ?? {},
    n = Number(flags[KEY]);
  if (typeof flags[NAME_KEY] === "string" && flags[NAME_KEY] !== (token.name ?? "")) return null;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const placed = token => Number(token?._stats?.createdTime) || 0;

/** Every token of one name on a scene with its number: stored ones kept, the rest numbered on from the highest. */
export function tokenNumbers(tokens, newestId = "") {
  const numbers = new Map(),
    used = new Set();
  for (const token of tokens) {
    const n = stored(token);
    if (n && !used.has(n)) {
      numbers.set(token.id, n);
      used.add(n);
    }
  }
  const rest = tokens
    .filter(token => !numbers.has(token.id))
    // The token just placed goes last: tokens carry no placing time in every Foundry version, so ids alone would let a
    // copy placed later take #1 from the original.
    .sort(
      (a, b) =>
        (a.id === newestId) - (b.id === newestId) || placed(a) - placed(b) || String(a.id).localeCompare(String(b.id))
    );
  // A number once used is not handed out again while a higher one stands, so "Guard #1" taken off the map is not
  // mistaken for a Guard placed later.
  let next = used.size ? Math.max(...used) + 1 : 1;
  for (const token of rest) numbers.set(token.id, next++);
  return numbers;
}

const sameName = token => [...(token?.parent?.tokens ?? [])].filter(other => (other.name ?? "") === (token.name ?? ""));

/** A token keeps its assigned label even after the last same-name peer leaves. */
export function tokenNumber(thing) {
  const token = tokenOf(thing);
  if (!token || !token.parent?.tokens) return "";
  const same = sameName(token);
  if (same.length < 2) return stored(token) ? `#${stored(token)}` : "";
  const n = tokenNumbers(same).get(token.id);
  return n ? `#${n}` : "";
}

/** A name with its token number when the name is shared on the scene. */
export function numberedName(name, thing) {
  const number = tokenNumber(thing);
  return number ? `${name} ${number}` : name;
}

/** An agent's code name, the one name the table uses for that agent on cards, buttons and rows (XG2-10). */
export function codeName(actor) {
  const code = actor?.type === "agent" ? actor.system?.codename : "";
  return typeof code === "string" ? code.trim() : "";
}

/** One character label for notices, dialogs and cards, including before the canvas finishes reloading. */
export function characterName(actor) {
  if (!actor) return "";
  if (codeName(actor)) return codeName(actor);
  const scene = globalThis.canvas?.scene ?? globalThis.game?.scenes?.viewed ?? globalThis.game?.scenes?.active;
  const token =
    actor.token ??
    actor.getActiveTokens?.()?.[0]?.document ??
    scene?.tokens?.find?.(row => actor.id && row.actorId === actor.id);
  return token ? numberedName(token.name || actor.name || "", token) : actor.name || "";
}

/** A combatant's name as the table sees it in every list and card: with its token number when the name is shared. */
export function combatantName(combatant) {
  if (codeName(combatant?.actor)) return codeName(combatant.actor);
  return numberedName(combatant?.name ?? "", combatant?.token ?? combatant);
}

/**
 * A combatant's name for this user, or "" when the GC keeps that combatant hidden from them. A player's sheet and
 * notices then say nothing of it, as the Combat tab does not list it.
 */
export function shownCombatantName(combatant, user = globalThis.game?.user) {
  if (!combatant) return "";
  if (user?.isGM !== true && combatant.hidden === true && combatant.isOwner !== true) return "";
  return combatantName(combatant);
}

/** The updates that write each shared-name token's number onto it, for the tokens that do not hold it yet. */
export function tokenNumberUpdates(token, { newestId = token.id } = {}) {
  const same = sameName(token);
  if (same.length < 2) return [];
  const numbers = tokenNumbers(same, newestId);
  return same
    .filter(other => stored(other) !== numbers.get(other.id) || other.flags?.[SCOPE]?.[NAME_KEY] !== (other.name ?? ""))
    .map(other => ({
      _id: other.id,
      [`flags.${SCOPE}.${KEY}`]: numbers.get(other.id),
      [`flags.${SCOPE}.${NAME_KEY}`]: other.name ?? ""
    }));
}
