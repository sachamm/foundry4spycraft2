/**
 * The GC's action dice when a mission of another Caliber starts (GC Console plan v17, 4.2; rule p.397). Pure.
 *
 * `sizeGCDice(pool, caliber)` takes the stored pool (`{ value, caliber, caliberShortfall }`) and the Caliber of the
 * mission now starting, and returns `{ value, caliber, caliberShortfall, change, from }`:
 *
 *  - the pool moves by 2 dice for each step between the Caliber it was sized for and the new one;
 *  - it never drops below 0; the dice that could not be taken are kept in `caliberShortfall`, and a later rise pays
 *    that off first, so going down and back up never leaves the GC with more than the pool began with;
 *  - `change` is the difference made to `value` and `from` the Caliber the pool was sized for (null when it had none).
 *
 * The result carries the new Caliber, so sizing it again changes nothing: one update, safe to repeat. A pool that
 * names no Caliber (an older build's) is only stamped with the new one.
 */
const whole = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);
const caliberOf = value => (Number.isSafeInteger(value) && value >= 1 && value <= 5 ? value : null);

export function sizeGCDice(pool, caliber) {
  const value = whole(pool?.value),
    shortfall = whole(pool?.caliberShortfall),
    from = caliberOf(pool?.caliber),
    to = caliberOf(caliber);
  if (to === null) throw new RangeError("A mission's Caliber is a whole number from 1 to 5.");
  if (from === null || from === to) return { value, caliber: to, caliberShortfall: shortfall, change: 0, from };
  const steps = 2 * (to - from);
  if (steps > 0) {
    const gain = Math.max(0, steps - shortfall);
    return {
      value: value + gain,
      caliber: to,
      caliberShortfall: Math.max(0, shortfall - steps),
      change: gain,
      from
    };
  }
  const next = Math.max(0, value + steps);
  return {
    value: next,
    caliber: to,
    caliberShortfall: shortfall + (-steps - (value - next)),
    change: next - value,
    from
  };
}
