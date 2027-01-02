/** The key a mission period has in an agent's reward and award ledgers. */
export const rewardKey = period => encodeURIComponent(String(period ?? "initial")).replaceAll(".", "%2E");

/** The period a record settles under: its own, else the one given (the period running). */
export const settlementPeriod = (record, running = "initial") => String(record?.periodKey ?? running ?? "initial");

/** Whether an agent's rewards hold a settlement for that period that Resume has not reopened. */
export function settledUnder(rewards, period) {
  const reward = rewards?.[rewardKey(period)];
  return !!reward && !reward.reopened;
}
