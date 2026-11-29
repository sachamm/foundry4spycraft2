/**
 * One number per token for characters that share a name, the same in every list, card and request: it follows the
 * tokens of that name on their scene in a fixed order (their ids), never the order a particular list happens to use.
 */

/** The token document behind an actor, a combatant or a token, or null. */
function tokenOf(thing) {
  if (!thing) return null;
  if (thing.documentName === "Token") return thing;
  if (thing.token?.documentName === "Token") return thing.token;
  if (thing.token?.document?.documentName === "Token") return thing.token.document;
  if (thing.parent?.documentName === "Token") return thing.parent;
  return null;
}

/** "#2" for the second token of its name on its scene, or "" when the name is not shared there. */
export function tokenNumber(thing) {
  const token = tokenOf(thing),
    scene = token?.parent;
  const name = token?.name ?? "";
  if (!token || !scene?.tokens) return "";
  const same = [...scene.tokens].filter(other => (other.name ?? "") === name).map(other => other.id);
  if (same.length < 2) return "";
  same.sort();
  return `#${same.indexOf(token.id) + 1}`;
}

/** A name with its token number when the name is shared on the scene. */
export function numberedName(name, thing) {
  const number = tokenNumber(thing);
  return number ? `${name} ${number}` : name;
}
