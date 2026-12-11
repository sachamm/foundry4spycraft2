/**
 * The order a skill's checks are offered in: open checks a player rolls first, then passive ones, then secret ones
 * the GC usually rolls, and checks that need specific gear last. Within each group the data order stands.
 */
const MODE_RANK = { Active: 0, "Active or Secret": 0, Passive: 1, Secret: 2 };

/** Whether a check can only be made with particular gear in hand. */
export const needsGear = check => /\bGear Only\b/.test(check?.tags ?? "");

export function orderSkillChecks(checks = []) {
  // An answer to someone else's action (resisting a Feint) needs that action named, so it never comes first.
  // Separate tiers, so no mode or gear need can lift one tier over the next: a skill's ordinary checks, then a combat
  // action made with a conveyance (a special use), then answers to someone else's action.
  const rank = check =>
    (check.role === "defender" ? 64 : 0) +
    (check.operatorKind ? 32 : 0) +
    (needsGear(check) ? 16 : 0) +
    (MODE_RANK[check.mode] ?? 0);
  return checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank(a.check) - rank(b.check) || a.index - b.index)
    .map(entry => entry.check);
}
