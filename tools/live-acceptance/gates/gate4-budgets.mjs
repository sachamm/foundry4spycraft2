/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 4: Full Interaction Accounting (§3 of #834).
 *
 * Delegates to modular Player (`gate4-player-budgets.mjs`) and GC
 * (`gate4-gc-budgets.mjs`) budget suites using real inputs, exact click counts,
 * and document-confirmed outcomes.
 */
import { dismissWelcomeTourAndModals, expandSidebar, resetFixtureHealth, unpauseGame } from "../session.mjs";
import { GATE4_GC_EXPECTED_CHECK_IDS, runGate4GcBudgetChecks } from "./gate4-gc-budgets.mjs";
import { GATE4_PLAYER_EXPECTED_CHECK_IDS, runGate4PlayerBudgetChecks } from "./gate4-player-budgets.mjs";

export const GATE4_EXPECTED_CHECK_IDS = Object.freeze([
  ...GATE4_PLAYER_EXPECTED_CHECK_IDS,
  ...GATE4_GC_EXPECTED_CHECK_IDS
]);

export async function runGate4BudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  console.log("\n=== Gate 4: Interaction Budgets ===");
  await dismissWelcomeTourAndModals(gcPage);
  await dismissWelcomeTourAndModals(player1Page);
  await unpauseGame(gcPage);
  await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
  await expandSidebar(gcPage, "chat");
  await expandSidebar(player1Page, "chat");

  await runGate4PlayerBudgetChecks({ gcPage, player1Page, fixtures, report, only });
  await runGate4GcBudgetChecks({ gcPage, player1Page, fixtures, report, only });
}
