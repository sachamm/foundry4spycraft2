/**
 * One number per token for characters that share a name, the same in every list, card and request: it follows the
 * tokens of that name on their scene in the order they were placed (ids break ties), so a token added later takes the
 * next number and never renumbers the ones already on the map.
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
  const same = [...scene.tokens].filter(other => (other.name ?? "") === name);
  if (same.length < 2) return "";
  const placed = other => Number(other._stats?.createdTime) || 0;
  same.sort((a, b) => placed(a) - placed(b) || String(a.id).localeCompare(String(b.id)));
  return `#${same.findIndex(other => other.id === token.id) + 1}`;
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
