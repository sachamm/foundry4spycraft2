/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 4: Full Interaction Accounting (§3 of #834) — Part 1 (Player budgets).
 *
 * Delegates to the Player budget suite (`gate4-player-budgets.mjs`) using real
 * inputs, exact click counts, and document-confirmed outcomes. GC budget rows
 * are wired in Part 2 (`#838`).
 */
import { dismissWelcomeTourAndModals, expandSidebar, resetFixtureHealth, unpauseGame } from "../session.mjs";
import { GATE4_PLAYER_EXPECTED_CHECK_IDS, runGate4PlayerBudgetChecks } from "./gate4-player-budgets.mjs";

export const GATE4_EXPECTED_CHECK_IDS = Object.freeze([...GATE4_PLAYER_EXPECTED_CHECK_IDS]);

export async function runGate4BudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  console.log("\n=== Gate 4: Interaction Budgets (Part 1: Player) ===");
  await dismissWelcomeTourAndModals(gcPage);
  await dismissWelcomeTourAndModals(player1Page);
  await unpauseGame(gcPage);
  await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
  await expandSidebar(gcPage, "chat");
  await expandSidebar(player1Page, "chat");

  await runGate4PlayerBudgetChecks({ gcPage, player1Page, fixtures, report, only });
}
