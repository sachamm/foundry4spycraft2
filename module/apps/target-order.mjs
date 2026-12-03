const disposition = actor => {
  const token =
    actor?.token ??
    actor?.getActiveTokens?.()?.[0]?.document ??
    globalThis.canvas?.scene?.tokens?.find?.(token => token.actor?.uuid === actor?.uuid);
  return (token?.document ?? token)?.disposition;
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
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
