const tokenOf = actor => {
  const token =
    actor?.token ??
    actor?.getActiveTokens?.()?.[0]?.document ??
    globalThis.canvas?.scene?.tokens?.find?.(token => token.actor?.uuid === actor?.uuid);
  return token?.document ?? token;
};
const disposition = actor => tokenOf(actor)?.disposition;
const distance = (actor, origin) => {
  const token = tokenOf(actor);
  if (!token || !origin || (token.parent?.id && origin.parent?.id && token.parent.id !== origin.parent.id)) return null;
  if (![token.x, token.y, origin.x, origin.y].every(Number.isFinite)) return null;
  const size = globalThis.canvas?.grid?.size ?? 1;
  return Math.hypot(
    token.x + ((token.width ?? 1) * size) / 2 - origin.x - ((origin.width ?? 1) * size) / 2,
    token.y + ((token.height ?? 1) * size) / 2 - origin.y - ((origin.height ?? 1) * size) / 2
  );
};

/** Keep the declared selection, but put known opponents before allies in its list. Unknown sides retain order. */
export function opponentsFirst(rows, attacker, actorOf = row => row) {
  const side = disposition(attacker);
  if (![1, -1].includes(side)) return rows;
  const rank = row => {
    const actor = actorOf(row);
    if (actor?.uuid === attacker.uuid) return 3;
    const other = disposition(actor);
    return ![1, -1].includes(other) ? 1 : other === side ? 2 : 0;
  };
  const origin = tokenOf(attacker);
  return [...rows].sort((a, b) => {
    const order = rank(a) - rank(b);
    if (order || rank(a) !== 0) return order;
    const first = distance(actorOf(a), origin),
      second = distance(actorOf(b), origin);
    return first === null ? (second === null ? 0 : 1) : second === null ? -1 : first - second;
  });
}
