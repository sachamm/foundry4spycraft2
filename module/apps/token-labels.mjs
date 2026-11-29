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

/** "#2" for the token numbered 2 among those of its name on its scene, or "" when the name is not shared there. */
export function tokenNumber(thing) {
  const token = tokenOf(thing);
  if (!token || !token.parent?.tokens) return "";
  const same = sameName(token);
  if (same.length < 2) return "";
  const n = tokenNumbers(same).get(token.id);
  return n ? `#${n}` : "";
}

/** A name with its token number when the name is shared on the scene. */
export function numberedName(name, thing) {
  const number = tokenNumber(thing);
  return number ? `${name} ${number}` : name;
}

/** A combatant's name as the table sees it in every list and card: with its token number when the name is shared. */
export function combatantName(combatant) {
  return numberedName(combatant?.name ?? "", combatant?.token ?? combatant);
}

/** The updates that write each shared-name token's number onto it, for the tokens that do not hold it yet. */
export function tokenNumberUpdates(token) {
  const same = sameName(token);
  if (same.length < 2) return [];
  const numbers = tokenNumbers(same, token.id);
  return same
    .filter(other => stored(other) !== numbers.get(other.id) || other.flags?.[SCOPE]?.[NAME_KEY] !== (other.name ?? ""))
    .map(other => ({
      _id: other.id,
      [`flags.${SCOPE}.${KEY}`]: numbers.get(other.id),
      [`flags.${SCOPE}.${NAME_KEY}`]: other.name ?? ""
    }));
}

/** On the active GC's client, a token placed or renamed into a shared name fixes the numbers of its name. */
export function installTokenNumbers() {
  const fix = token => {
    if (globalThis.game?.users?.activeGM?.isSelf !== true) return;
    const updates = tokenNumberUpdates(token);
    if (updates.length) token.parent?.updateEmbeddedDocuments?.("Token", updates).catch(() => {});
  };
  globalThis.Hooks?.on?.("createToken", fix);
  // The map's nameplate carries the number too, so "Guard #2" in a list can be found on the map.
  globalThis.Hooks?.on?.("refreshToken", token => {
    const plate = token?.nameplate,
      document = token?.document;
    if (!plate || !document) return;
    const text = numberedName(document.name ?? "", document);
    if (plate.text !== text) plate.text = text;
  });
  globalThis.Hooks?.on?.("updateToken", (token, changed) => {
    if (Object.hasOwn(changed ?? {}, "name")) fix(token);
  });
}
