/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 1: Live Layouts & Environment Matrix (#834).
 *
 * Covers:
 * - Core-only Foundry control world (synthetic minimal manifest) + core replication baseline
 * - Empty world x noCanvas: true/false
 * - Active Welcome Tour: starts real tour, proves it is active, checks overlap with Spycraft
 *   dialogs / GC dice setup, and verifies dismissal (never passes if precondition not observed)
 * - Real requestSkillCheck() dialog & posted request card
 * - Agent Play layout budgets (base <= 482px, base+context <= 594px with mission + conflict +
 *   waiting defense + Shaken + 3rd weapon below the fold, .rail-scroll no-scroll, Boost Defense visible)
 *   across light/dark themes and 1280x720 + 1366x768 viewports
 * - GC Combat budgets by WIDTH: 626px at 480px wide (480x752 and 480x800 popouts) and 692px at
 *   300px wide (sidebar console), measured from top of console content (scrollTop = 0), plus
 *   12- and 60-combatant auto-reveal and real 300px Foundry Combat sidebar
 * - NPC Play sheets (480x640, <= 536px, Weapons + Damage Save/Special health visible, zero Edit buttons)
 *   across all 5 NPC kinds in BOTH plain and flat-footed (real loss) states
 * - Chat card via real system attack roll on real 300px sidebar (<= 230px with long name +
 *   2 dice sources + inline Cover), recording viewer identity
 * - Zero Spycraft-originated page errors and console TypeErrors (full stacks preserved)
 */
import fs from "node:fs";
import path from "node:path";
import { addCheck } from "../lib/report.mjs";
import { matchesOnlyFilter } from "../lib/cli.mjs";

export const GATE1_EXPECTED_CHECK_IDS = Object.freeze([
  "g1-core-only-control",
  "g1-empty-world-nocanvas-matrix",
  "g1-uninitialized-gc-dice-attack",
  "g1-welcome-tour-overlap",
  "g1-request-skill-check",
  "g1-agent-play-light-1280x720",
  "g1-agent-play-light-1366x768",
  "g1-agent-play-dark-1280x720",
  "g1-agent-play-dark-1366x768",
  "g1-gc-combat-popout-480x752",
  "g1-gc-combat-popout-480x800",
  "g1-gc-combat-sidebar-300px",
  "g1-gc-combat-auto-reveal",
  "g1-combat-sidebar-300px",
  "g1-npc-play-graded-standard-flatfooted",
  "g1-npc-play-ungraded-standard-flatfooted",
  "g1-npc-play-special-flatfooted",
  "g1-npc-play-promoted-flatfooted",
  "g1-npc-play-partner-flatfooted",
  "g1-npc-play-graded-standard-plain",
  "g1-npc-play-ungraded-standard-plain",
  "g1-npc-play-special-plain",
  "g1-npc-play-promoted-plain",
  "g1-npc-play-partner-plain",
  "g1-chat-card-300px",
  "g1-chat-card-300px-threat",
  "g1-chat-card-300px-error",
  "g1-zero-spycraft-pageerrors"
]);
import {
  captureScreenshot,
  clearForcedD20,
  closeOpenWindows,
  detectTourOrModalOverlap,
  dismissWelcomeTourAndModals,
  expandSidebar,
  openClient,
  setForcedD20,
  setUiTheme,
  unpauseGame
} from "../session.mjs";

const VIEWPORTS = [
  { label: "1280x720", width: 1280, height: 720 },
  { label: "1366x768", width: 1366, height: 768 }
];

const THEMES = ["light", "dark"];

async function runCheck(report, only, { gate = 1, id, title }, fn) {
  if (!matchesOnlyFilter(id, only)) return;
  const t0 = Date.now();
  try {
    const res = await fn();
    addCheck(report, {
      gate,
      id,
      title,
      status: res.status,
      reason: res.reason ?? "",
      evidence: res.evidence ?? null,
      screenshot: res.screenshot ?? null,
      durationMs: Date.now() - t0
    });
    console.log(`  [Gate ${gate}] ${id}: ${res.status}`);
  } catch (err) {
    addCheck(report, {
      gate,
      id,
      title,
      status: "fail",
      reason: err?.message ?? String(err),
      evidence: { stack: String(err?.stack ?? "") },
      durationMs: Date.now() - t0
    });
    console.log(`  [Gate ${gate}] ${id}: fail (${err?.message ?? err})`);
  }
}

/** Record the core-only synthetic system control check from the pre-run baseline. */
export async function recordCoreOnlyControlCheck({ coreControlBaseline, report, only }) {
  await runCheck(
    report,
    only,
    {
      id: "g1-core-only-control",
      title: "Core-only Foundry control world loads cleanly and captures core replication baseline"
    },
    async () => {
      if (!coreControlBaseline) {
        return {
          status: "fail",
          reason: "Core-only control world did not run or returned no baseline."
        };
      }
      const ok = Boolean(coreControlBaseline.ready);
      return {
        status: ok ? "pass" : "fail",
        reason: ok ? "" : "Core-only control world failed to reach ready state.",
        evidence: coreControlBaseline
      };
    }
  );
}

/** Run pre-seed empty-world checks (noCanvas: true & noCanvas: false) before fixtures are created. */
export async function runGate1EmptyWorldChecks({ browser, baseUrl, report, only }) {
  await runCheck(
    report,
    only,
    {
      id: "g1-empty-world-nocanvas-matrix",
      title: "Empty world loads cleanly under noCanvas=true and noCanvas=false without Spycraft page errors"
    },
    async () => {
      const beforePageErrors = report.pageErrors.filter(e => e.spycraftOriginated).length;
      const beforeConsoleErrors = report.consoleErrors.filter(e => e.spycraftOriginated).length;
      const results = {};

      for (const noCanvas of [true, false]) {
        const key = noCanvas ? "noCanvasTrue" : "noCanvasFalse";
        const client = await openClient(browser, {
          baseUrl,
          username: "Gamemaster",
          clientName: `GC-empty-${key}`,
          report,
          noCanvas,
          viewport: { width: 1280, height: 720 }
        });
        try {
          await client.page.waitForTimeout(800);
          const overlap = await detectTourOrModalOverlap(client.page);
          const info = await client.page.evaluate(() => ({
            ready: Boolean(globalThis.game?.ready),
            actors: globalThis.game?.actors?.size ?? -1,
            scenes: globalThis.game?.scenes?.size ?? -1,
            canvasReady: Boolean(globalThis.canvas?.ready),
            noCanvas: Boolean(globalThis.game?.settings?.get("core", "noCanvas"))
          }));
          results[key] = { ...info, overlap };
        } finally {
          await client.context.close().catch(() => {});
        }
      }

      const afterPageErrors = report.pageErrors.filter(e => e.spycraftOriginated).length;
      const afterConsoleErrors = report.consoleErrors.filter(e => e.spycraftOriginated).length;
      const newSpycraftPageErrors = afterPageErrors - beforePageErrors;
      const newSpycraftConsoleErrors = afterConsoleErrors - beforeConsoleErrors;
      const newSpycraftErrors = newSpycraftPageErrors + newSpycraftConsoleErrors;
      const noCanvasApplied =
        results.noCanvasTrue?.noCanvas === true &&
        results.noCanvasTrue?.canvasReady === false &&
        results.noCanvasFalse?.noCanvas === false &&
        results.noCanvasFalse?.canvasReady === true;
      const ok =
        results.noCanvasTrue?.ready && results.noCanvasFalse?.ready && noCanvasApplied && newSpycraftErrors === 0;
      return {
        status: ok ? "pass" : "fail",
        reason: ok
          ? ""
          : `Empty world check failed (noCanvasApplied=${noCanvasApplied}, newSpycraftPageErrors=${newSpycraftPageErrors}, newSpycraftConsoleErrors=${newSpycraftConsoleErrors}).`,
        evidence: { ...results, noCanvasApplied, newSpycraftPageErrors, newSpycraftConsoleErrors, newSpycraftErrors }
      };
    }
  );
}

/** Measure GC Console combat layout from the top of the console content (scrollTop = 0). */
async function measureGcCombatSurface(gcPage, { selectorRoot, widthBudget }) {
  return gcPage.evaluate(
    ({ rootType, budget }) => {
      const el = rootType === "popout" ? globalThis.ui?.gc?.popout?.element : globalThis.ui?.gc?.element;
      if (!el) return { rendered: false };

      const body = el.querySelector(".gc-console-body") ?? el;
      // Reset scroll to 0 so we measure from the true top of the console content.
      body.scrollTop = 0;
      const orderScroller = el.querySelector(".gc-combat-order");
      if (orderScroller) orderScroller.scrollTop = 0;

      const bodyRect = body.getBoundingClientRect();
      const acting = el.querySelector(".gc-acting");
      const actingRect = acting?.getBoundingClientRect();
      const delayBtn = el.querySelector('[data-action="actingDelay"], [data-action="delayAction"]');
      const readyBtn = el.querySelector('[data-action="actingReady"], [data-action="readyAction"]');
      const cardStepBtn = el.querySelector('[data-action="actingCardStep"], [data-action="cardNextStep"]');
      const rows = [
        ...el.querySelectorAll(".gc-combat-order li:not(.gc-combat-head), .gc-order-row, .gc-combatant-row")
      ];
      const visibleRows = rows.filter(r => {
        const rr = r.getBoundingClientRect();
        return rr.height > 0 && rr.top >= bodyRect.top - 2 && rr.bottom <= bodyRect.bottom + 2;
      });
      const sixthRowBottom = rows[5] ? rows[5].getBoundingClientRect().bottom : null;
      // Distance from the top of the console body content (with scrollTop = 0) through the 6th combatant row.
      const throughSixRowsHeight = sixthRowBottom !== null ? Math.round(sixthRowBottom - bodyRect.top) : null;

      const allButtons = [...el.querySelectorAll("button")].map(b => b.textContent.trim());
      const hasDelay = Boolean(delayBtn) || allButtons.some(t => /\bDelay\b/i.test(t));
      const hasReady = Boolean(readyBtn) || allButtons.some(t => /\bReady\b/i.test(t));
      const hasCardStep = Boolean(cardStepBtn) || allButtons.some(t => /\bCard:/i.test(t));

      return {
        rendered: true,
        budget,
        surfaceWidth: Math.round(el.getBoundingClientRect().width),
        surfaceHeight: Math.round(el.getBoundingClientRect().height),
        bodyHeight: Math.round(bodyRect.height),
        bodyScrollTop: Math.round(body.scrollTop),
        actingVisible: Boolean(actingRect && actingRect.height > 0),
        hasCardStep,
        hasDelay,
        hasReady,
        totalRows: rows.length,
        visibleRowCount: visibleRows.length,
        throughSixRowsHeight
      };
    },
    { rootType: selectorRoot, budget: widthBudget }
  );
}

/** Run populated-world Gate 1 layout checks against live GC1 and Player1 clients. */
export async function runGate1PopulatedChecks({ gcPage, player1Page, fixtures, report, outDir, only }) {
  await unpauseGame(gcPage);

  // 0. Uninitialized GC Action Dice check: before GC dice are set up, verify whether GC can resolve an attack.
  await runCheck(
    report,
    only,
    {
      id: "g1-uninitialized-gc-dice-attack",
      title: "GC can resolve an attack in a world where GC action dice were never set up"
    },
    async () => {
      let msgId = null;
      try {
        await dismissWelcomeTourAndModals(gcPage);
        await expandSidebar(gcPage, "chat");
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const diceState = g.settings.get("spycraft2", "gcActionDice");
          const attacker = g.actors.get(fx.npcs.gradedStandard);
          const targetDoc = [...g.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.p1SampleId);
          const targetPlaceable = globalThis.canvas?.tokens?.placeables?.find(t => t.id === targetDoc?.id);
          if (targetPlaceable) targetPlaceable.setTarget(true, { user: g.user, releaseOthers: true });
          const weapon = attacker.items.find(i => i.type === "weapon");
          const beforeIds = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, { dialog: false, skipDialog: true, target: targetDoc?.uuid ?? null });
          let newMsg = null;
          let submitted = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            if (!submitted) {
              const btn = document.querySelector(
                'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
              );
              if (btn) {
                btn.click();
                submitted = true;
              }
            }
            newMsg = [...g.messages.values()]
              .reverse()
              .find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
            if (newMsg) break;
          }
          return {
            diceInitializedBefore: Boolean(diceState?.initialized),
            msgId: newMsg?.id ?? null
          };
        }, fixtures);
        msgId = setup.msgId;

        if (setup.diceInitializedBefore) {
          return {
            status: "fail",
            reason: "Precondition not observed: GC action dice were already initialized before this check.",
            evidence: setup
          };
        }
        if (!msgId) {
          return {
            status: "fail",
            reason: "GC attack roll did not post a card when GC action dice were uninitialized.",
            evidence: setup
          };
        }

        await gcPage.waitForTimeout(500);
        // If inline Cover is rendered on the card, select "No cover" so cover validation does not block Resolve.
        const inlineCover = gcPage.locator(`.chat-message[data-message-id="${msgId}"] select.sc2-inline-cover`).first();
        if ((await inlineCover.count()) > 0) {
          await inlineCover.selectOption({ label: "No cover" }).catch(async () => {
            await inlineCover.selectOption("0").catch(() => {});
          });
          await gcPage.waitForTimeout(250);
        }
        // Click the primary Resolve button on the posted card and check whether it resolves without error/refusal.
        const resolveBtn = gcPage.locator(`.chat-message[data-message-id="${msgId}"] .sc2-primary-action`).first();
        const hasResolveBtn = (await resolveBtn.count()) > 0;
        if (!hasResolveBtn) {
          return {
            status: "fail",
            reason: "No primary Resolve button rendered on GC attack card when GC dice are uninitialized.",
            evidence: setup
          };
        }
        await resolveBtn.click({ timeout: 5000 });
        await gcPage.waitForTimeout(800);

        const resolvedState = await gcPage.evaluate(id => {
          const msg = globalThis.game.messages.get(id);
          const check = msg?.flags?.spycraft2 ?? {};
          const cardText = document.querySelector(`.chat-message[data-message-id="${id}"]`)?.innerText ?? "";
          return {
            hasAttackResolution: Boolean(check.attackResolution),
            resolved: Boolean(check.resolved || typeof check.successConfirmed === "boolean" || check.attackResolution),
            cardTextSnippet: cardText.slice(0, 220)
          };
        }, msgId);

        return {
          status: resolvedState.resolved ? "pass" : "fail",
          reason: resolvedState.resolved
            ? ""
            : "GC could not resolve the attack while GC action dice were uninitialized.",
          evidence: { ...setup, ...resolvedState }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(async id => {
            const g = globalThis.game;
            if (id) await g.messages.get(id)?.delete?.();
            for (const t of globalThis.canvas?.tokens?.placeables ?? []) {
              t.setTarget(false, { user: g.user });
            }
          }, msgId)
          .catch(() => {});
      }
    }
  );

  // Ensure GC Action Dice are initialized for all remaining populated checks even when --only skips g1-uninitialized-gc-dice-attack.
  await gcPage
    .evaluate(async () => {
      if (globalThis.game.spycraft2?.gcDice?.initialize) {
        await globalThis.game.spycraft2.gcDice.initialize({
          playersPresent: 2,
          caliber: 2,
          replaceExisting: true
        });
      }
    })
    .catch(() => {});

  // 1. Welcome Tour: start a real Foundry Tour, prove it is active, check overlap with Spycraft
  //    controls/dialogs, and verify it can be dismissed. Never passes if tour did not activate.
  await runCheck(
    report,
    only,
    {
      id: "g1-welcome-tour-overlap",
      title: "Active Welcome Tour does not overlap Spycraft controls and dismisses cleanly"
    },
    async () => {
      const startInfo = await gcPage.evaluate(async () => {
        const tours = globalThis.game?.tours;
        if (!tours) return { started: false, reason: "game.tours unavailable" };
        const candidate =
          tours.get("core.welcome") ??
          [...tours.values()].find(t => t.canBeResumed || typeof t.start === "function") ??
          null;
        if (!candidate) {
          return { started: false, reason: `no tours registered (size=${tours.size})` };
        }
        try {
          if (typeof candidate.reset === "function") await candidate.reset();
          await candidate.start();
          return { started: true, tourId: candidate.id, stepIndex: candidate.stepIndex ?? 0 };
        } catch (err) {
          return { started: false, tourId: candidate.id, reason: err?.message ?? String(err) };
        }
      });
      await gcPage.waitForTimeout(500);

      const activeState = await gcPage.evaluate(() => {
        const tourEl = document.querySelector(".tour, .tour-overlay, #tour-fadeout, [data-tour]");
        const visible = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const activeTour = globalThis.foundry?.nue?.Tour?.activeTour ?? null;
        return {
          hasActiveTourInstance: Boolean(activeTour),
          tourVisible: visible(tourEl),
          tourRect: tourEl ? tourEl.getBoundingClientRect().toJSON() : null
        };
      });

      if (!startInfo.started || !activeState.tourVisible) {
        await dismissWelcomeTourAndModals(gcPage);
        await dismissWelcomeTourAndModals(player1Page);
        return {
          status: "fail",
          reason: `Precondition not observed: Welcome Tour never became visibly active (${startInfo.reason ?? "tour element not visible"}).`,
          evidence: { startInfo, activeState }
        };
      }

      // Open GC Console while tour is active and check whether tour tooltip overlaps GC dice controls.
      let overlapCheck;
      let shot;
      try {
        await gcPage.evaluate(async () => {
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
        });
        await gcPage.waitForTimeout(450);

        overlapCheck = await gcPage.evaluate(() => {
          const tourEl = document.querySelector(".tour");
          const diceEl = document.querySelector(".gc-top-widgets, .gc-dice, [data-action='shellSetUpDice']");
          if (!tourEl || !diceEl) {
            return { measured: false, overlaps: false };
          }
          const a = tourEl.getBoundingClientRect();
          const b = diceEl.getBoundingClientRect();
          const overlaps = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
          return {
            measured: true,
            overlaps,
            tourRect: { x: Math.round(a.x), y: Math.round(a.y), w: Math.round(a.width), h: Math.round(a.height) },
            diceRect: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }
          };
        });

        shot = await captureScreenshot(gcPage, outDir, "g1-welcome-tour-gc.png");
      } finally {
        await dismissWelcomeTourAndModals(gcPage).catch(() => {});
        await dismissWelcomeTourAndModals(player1Page).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
      }
      await gcPage.waitForTimeout(300);

      const afterDismiss = await detectTourOrModalOverlap(gcPage);
      const failures = [];
      if (!overlapCheck.measured) {
        failures.push(
          "Precondition not observed: Welcome Tour tooltip or GC dice controls were not measurable during overlap check"
        );
      }
      if (overlapCheck.overlaps) failures.push("Active Welcome Tour overlaps GC Console dice/top controls");
      if (afterDismiss.tourVisible || afterDismiss.setupModalVisible) {
        failures.push("Welcome Tour or setup modal remained visible after dismissal");
      }

      return {
        status: failures.length === 0 ? "pass" : "fail",
        reason: failures.join("; "),
        evidence: { startInfo, activeState, overlapCheck, afterDismiss },
        screenshot: shot
      };
    }
  );

  // 2. Real requestSkillCheck() dialog & posted card check.
  await runCheck(
    report,
    only,
    {
      id: "g1-request-skill-check",
      title: "Real requestSkillCheck() opens cleanly and posts a request card"
    },
    async () => {
      await closeOpenWindows(gcPage);
      const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
      const beforeMsgs = beforeIds.length;
      try {
        await gcPage.evaluate(async () => {
          const mod = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void mod.requestSkillCheck();
        });
        await gcPage.waitForTimeout(700);

        const dialogInfo = await gcPage.evaluate(() => {
          const dlg = document.querySelector("dialog[open], .application.dialog");
          if (!dlg) return { opened: false };
          const rect = dlg.getBoundingClientRect();
          const title = dlg.querySelector(".window-title")?.textContent?.trim() ?? "";
          const submitBtn = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
          return {
            opened: true,
            title,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            hasSubmit: Boolean(submitBtn)
          };
        });

        const shot = await captureScreenshot(gcPage, outDir, "g1-request-skill-check.png");
        if (!dialogInfo.opened) {
          return {
            status: "fail",
            reason: "requestSkillCheck() did not open a visible dialog.",
            evidence: dialogInfo,
            screenshot: shot
          };
        }

        const submitBtn = gcPage
          .locator(
            'dialog[open] footer button[type="submit"], .application.dialog footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
          )
          .first();
        await submitBtn.click({ timeout: 5000 });
        await gcPage.waitForTimeout(1000);

        const afterMsgs = await gcPage.evaluate(() => globalThis.game.messages.size);
        const posted = afterMsgs > beforeMsgs;
        return {
          status: posted ? "pass" : "fail",
          reason: posted
            ? ""
            : `Submitting requestSkillCheck() did not create a chat message (${beforeMsgs} -> ${afterMsgs}).`,
          evidence: { dialogInfo, beforeMsgs, afterMsgs },
          screenshot: shot
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(async prev => {
            const s = new Set(prev);
            for (const m of [...globalThis.game.messages.values()]) {
              if (!s.has(m.id)) await m.delete().catch(() => {});
            }
          }, beforeIds)
          .catch(() => {});
      }
    }
  );

  // 3. Agent Play layout budgets (mission + conflict + waiting defense + Shaken + 3rd weapon below the fold)
  //    across both themes (light, dark) and both viewports (1280x720, 1366x768).
  const needsAgentPlay = VIEWPORTS.some(vp =>
    THEMES.some(th => matchesOnlyFilter(`g1-agent-play-${th}-${vp.label}`, only))
  );
  if (needsAgentPlay) {
    let stressSetup = null;
    let stressSetupError = null;
    try {
      stressSetup = await gcPage.evaluate(async fx => {
        const g = globalThis.game;
        const stressActor = g.actors.get(fx.layoutStressAgentId);
        const attackerActor = g.actors.get(fx.npcs.gradedStandard);
        const scene = g.scenes.get(fx.scenes.tactical);
        const stressTok = [...scene.tokens].find(t => t.actorId === stressActor.id);
        const attackerTok = [...scene.tokens].find(t => t.actorId === attackerActor.id);

        if (typeof stressActor.toggleStatusEffect !== "function") {
          throw new Error("Actor#toggleStatusEffect is unavailable on Layout Stress Agent.");
        }
        if (!stressActor.statuses?.has?.("shaken-1")) {
          await stressActor.toggleStatusEffect("shaken-1", { active: true });
        }

        const conflicts = structuredClone(g.settings.get("spycraft2", "conflicts") ?? {});
        conflicts["accept-conflict-1"] = {
          id: "accept-conflict-1",
          name: "Courtyard Chase",
          type: "chase",
          round: 1,
          lead: 5,
          step: "strategies",
          predator: { actorUuid: stressActor.uuid, name: stressActor.name },
          prey: { actorUuid: attackerActor.uuid, name: attackerActor.name },
          predatorStrategySubmitted: false,
          preyStrategySubmitted: false
        };
        await g.settings.set("spycraft2", "conflicts", conflicts);

        const roll = await new globalThis.Roll("1d20 + 5").evaluate();
        const msg = await globalThis.ChatMessage.create({
          speaker: { scene: scene.id, token: attackerTok?.id, actor: attackerActor.id, alias: attackerActor.name },
          flavor: "Attack: Service Pistol",
          rolls: [roll],
          flags: {
            spycraft2: {
              checkKind: "attack",
              actorUuid: attackerActor.uuid,
              rawTotal: roll.total,
              effectiveTotal: roll.total,
              naturalDie: roll.dice?.[0]?.total ?? 10,
              attackContext: {
                targetActorUuid: stressActor.uuid,
                target: {
                  actorUuid: stressActor.uuid,
                  tokenUuid: stressTok?.uuid ?? null,
                  name: stressActor.name
                },
                attacker: {
                  actorUuid: attackerActor.uuid,
                  tokenUuid: attackerTok?.uuid ?? null,
                  name: attackerActor.name
                },
                weaponName: "Service Pistol",
                mode: "ranged"
              }
            }
          }
        });

        const combat = g.combats.get(fx.combatId);
        const prevTurn = combat.turn;
        const stressCombatantIdx = combat.turns.findIndex(c => c.actorId === stressActor.id);
        if (stressCombatantIdx >= 0 && combat.turn !== stressCombatantIdx) {
          await combat.update({ turn: stressCombatantIdx });
        }

        return {
          shakenActive: Boolean(stressActor.statuses?.has?.("shaken-1")),
          weaponCount: stressActor.items.filter(i => i.type === "weapon").length,
          waitingMsgId: msg.id,
          prevTurn
        };
      }, fixtures);
    } catch (err) {
      stressSetupError = err;
    }

    try {
      for (const theme of THEMES) {
        if (!stressSetupError) {
          await setUiTheme(player1Page, theme, { waitForCanvas: true });
        }
        for (const vp of VIEWPORTS) {
          await runCheck(
            report,
            only,
            {
              id: `g1-agent-play-${theme}-${vp.label}`,
              title: `Agent Play layout (${theme}, ${vp.label}): base<=482, +context<=594, rail no-scroll, Boost Defense visible`
            },
            async () => {
              if (stressSetupError) {
                return {
                  status: "fail",
                  reason: `Agent Play stress setup failed: ${stressSetupError.message ?? stressSetupError}`,
                  evidence: { stack: String(stressSetupError.stack ?? "") }
                };
              }
              await player1Page.setViewportSize({ width: vp.width, height: vp.height });
              await closeOpenWindows(player1Page);

              // First measure base blocks directly (no context line, no Shaken, 2 weapons on p1SampleId).
              const savedMissionState = await gcPage.evaluate(async fx => {
                const g = globalThis.game;
                const conflicts = structuredClone(g.settings.get("spycraft2", "conflicts") ?? {});
                const prevMissionSetting = structuredClone(g.settings.get("spycraft2", "mission") ?? null);
                await g.settings.set("spycraft2", "conflicts", {});
                if (prevMissionSetting) {
                  await g.settings.set("spycraft2", "mission", {
                    ...prevMissionSetting,
                    active: false,
                    state: "planned"
                  });
                }
                const mDoc = g.journal.get(fx.missionJournalId);
                const prevDocState = mDoc?.flags?.spycraft2?.mission?.state ?? null;
                if (mDoc && prevDocState) {
                  await mDoc.update({ "flags.spycraft2.mission.state": "planned" });
                }
                return { conflicts, prevMissionSetting, prevDocState };
              }, fixtures);
              let directBase;
              let baseShot;
              try {
                await player1Page.evaluate(async actorId => {
                  const actor = globalThis.game.actors.get(actorId);
                  await actor.sheet.render({ force: true });
                }, fixtures.p1SampleId);
                await player1Page.waitForTimeout(550);
                directBase = await player1Page.evaluate(actorId => {
                  const actor = globalThis.game.actors.get(actorId);
                  const el = actor?.sheet?.element;
                  if (!el) return { rendered: false };
                  const dash = el.querySelector(".play-dashboard");
                  const skills = el.querySelector(".dashboard-skills");
                  const contextEl = el.querySelector(
                    ".play-dashboard > .sc2-mission-strip, .play-dashboard > .conflict-strip, .play-dashboard > .readied-line, .play-dashboard > .waiting-defense-line"
                  );
                  const extraContext = el.querySelector(".sc2-extra-context");
                  const weapons = [...el.querySelectorAll(".dashboard-weapons .sc2-weapon")];
                  const height =
                    dash && skills
                      ? Math.round(skills.getBoundingClientRect().bottom - dash.getBoundingClientRect().top)
                      : null;
                  return {
                    rendered: true,
                    actorName: actor.name,
                    weaponCount: weapons.length,
                    hasAnyContext: Boolean(contextEl || extraContext),
                    height
                  };
                }, fixtures.p1SampleId);
                baseShot = await captureScreenshot(player1Page, outDir, `g1-agent-play-base-${theme}-${vp.label}.png`);
              } finally {
                await closeOpenWindows(player1Page).catch(() => {});
                await gcPage
                  .evaluate(
                    async ({ fx, saved }) => {
                      const g = globalThis.game;
                      await g.settings.set("spycraft2", "conflicts", saved.conflicts);
                      if (saved.prevMissionSetting) {
                        await g.settings.set("spycraft2", "mission", saved.prevMissionSetting);
                      }
                      const mDoc = g.journal.get(fx.missionJournalId);
                      if (mDoc && saved.prevDocState) {
                        await mDoc.update({ "flags.spycraft2.mission.state": saved.prevDocState });
                      }
                    },
                    { fx: fixtures, saved: savedMissionState }
                  )
                  .catch(() => {});
              }

              await player1Page.evaluate(async actorId => {
                const actor = globalThis.game.actors.get(actorId);
                await actor.sheet.render({ force: true });
              }, fixtures.layoutStressAgentId);
              await player1Page.waitForTimeout(700);

              const m = await player1Page.evaluate(
                async ({ actorId, waitingMsgId, baseMeasurement }) => {
                  const actor = globalThis.game.actors.get(actorId);
                  const el = actor?.sheet?.element;
                  if (!el) return { rendered: false };
                  const { waitingDefenseChecks } = await import("/systems/spycraft2/module/apps/target-response.mjs");
                  const waitingList = waitingDefenseChecks(actor);
                  const waitingDefenseIds = waitingList.map(w => w.messageId);
                  const sheetRect = el.getBoundingClientRect();
                  const dash = el.querySelector(".play-dashboard");
                  const railScroll = el.querySelector(".rail-scroll");
                  const boostBtn = el.querySelector('[data-action="boostDefense"]');
                  const weapons = [...el.querySelectorAll(".dashboard-weapons .sc2-weapon")];
                  const skills = el.querySelector(".dashboard-skills");
                  const contextEl = el.querySelector(
                    ".play-dashboard > .sc2-mission-strip, .play-dashboard > .conflict-strip, .play-dashboard > .readied-line, .play-dashboard > .waiting-defense-line"
                  );
                  const waitingBtn = el.querySelector('[data-action="checkWaitingDefense"]');
                  const extraContext = el.querySelector(".sc2-extra-context");
                  const primaryActions = el.querySelectorAll(".play-dashboard .sc2-primary-action").length;

                  const dashTop = dash ? dash.getBoundingClientRect().top : 0;
                  const thirdWeaponDelta =
                    weapons[2] && weapons[1]
                      ? weapons[2].getBoundingClientRect().bottom - weapons[1].getBoundingClientRect().bottom
                      : weapons[2]
                        ? weapons[2].getBoundingClientRect().height
                        : 0;
                  const skillsBottom = skills ? skills.getBoundingClientRect().bottom : 0;

                  const withTwoWeaponsAndContext =
                    skills && dash ? Math.round(skillsBottom - dashTop - thirdWeaponDelta) : null;
                  const withThreeWeaponsAndContext = skills && dash ? Math.round(skillsBottom - dashTop) : null;
                  const baseBlocksOnly = baseMeasurement?.height ?? null;

                  const railScrollHeight = railScroll ? Math.round(railScroll.scrollHeight) : null;
                  const railClientHeight = railScroll ? Math.round(railScroll.clientHeight) : null;
                  const railNoScroll =
                    railScrollHeight !== null && railClientHeight !== null
                      ? railScrollHeight <= railClientHeight + 1
                      : false;

                  let boostVisible = false;
                  if (boostBtn) {
                    const br = boostBtn.getBoundingClientRect();
                    boostVisible =
                      br.width > 0 && br.height > 0 && br.top >= sheetRect.top - 1 && br.bottom <= sheetRect.bottom + 1;
                  }

                  return {
                    rendered: true,
                    weaponCount: weapons.length,
                    primaryActions,
                    baseBlocksOnly,
                    directBase: baseMeasurement,
                    thirdWeaponDelta: Math.round(thirdWeaponDelta),
                    withTwoWeaponsAndContext,
                    withThreeWeaponsAndContext,
                    railScrollHeight,
                    railClientHeight,
                    railNoScroll,
                    boostVisible,
                    waitingDefenseIds,
                    waitingDefenseMatchesSeeded: Boolean(waitingMsgId && waitingDefenseIds.includes(waitingMsgId)),
                    waitingDefenseButtonRendered: Boolean(waitingBtn),
                    waitingDefenseButtonMsgId: waitingBtn?.dataset?.messageId ?? null,
                    hasContextLine: Boolean(contextEl || extraContext),
                    hasExtraContext: Boolean(extraContext),
                    extraContextText: extraContext?.querySelector("summary")?.textContent?.trim() ?? null,
                    shakenStampPresent: Boolean(el.querySelector(".sc2-stamp"))
                  };
                },
                {
                  actorId: fixtures.layoutStressAgentId,
                  waitingMsgId: stressSetup.waitingMsgId,
                  baseMeasurement: directBase
                }
              );

              const shot = await captureScreenshot(player1Page, outDir, `g1-agent-play-${theme}-${vp.label}.png`);
              m.baseScreenshot = baseShot;

              // Second stress measurement: conflict leading (no waiting defense, conflict as primary strip,
              // mission as single waiting extra) — guards the taller 592px #884 case under the same 594px limit.
              let conflictLead;
              let conflictLeadShot;
              try {
                await gcPage.evaluate(async msgId => {
                  await globalThis.game.messages.get(msgId)?.update?.({ "flags.spycraft2.superseded": true });
                }, stressSetup.waitingMsgId);
                await player1Page.evaluate(async actorId => {
                  const actor = globalThis.game.actors.get(actorId);
                  await actor.sheet.render({ force: true });
                }, fixtures.layoutStressAgentId);
                await player1Page.waitForTimeout(550);

                conflictLead = await player1Page.evaluate(async actorId => {
                  const actor = globalThis.game.actors.get(actorId);
                  const el = actor?.sheet?.element;
                  if (!el) return { rendered: false };
                  const { waitingDefenseChecks } = await import("/systems/spycraft2/module/apps/target-response.mjs");
                  const waitingCount = waitingDefenseChecks(actor).length;
                  const sheetRect = el.getBoundingClientRect();
                  const dash = el.querySelector(".play-dashboard");
                  const railScroll = el.querySelector(".rail-scroll");
                  const boostBtn = el.querySelector('[data-action="boostDefense"]');
                  const weapons = [...el.querySelectorAll(".dashboard-weapons .sc2-weapon")];
                  const skills = el.querySelector(".dashboard-skills");
                  const primaryConflict = el.querySelector(".play-dashboard > .conflict-strip");
                  const extraContext = el.querySelector(".sc2-extra-context");
                  const dashTop = dash ? dash.getBoundingClientRect().top : 0;
                  const thirdWeaponDelta =
                    weapons[2] && weapons[1]
                      ? weapons[2].getBoundingClientRect().bottom - weapons[1].getBoundingClientRect().bottom
                      : weapons[2]
                        ? weapons[2].getBoundingClientRect().height
                        : 0;
                  const skillsBottom = skills ? skills.getBoundingClientRect().bottom : 0;
                  const withTwoWeaponsAndContext =
                    skills && dash ? Math.round(skillsBottom - dashTop - thirdWeaponDelta) : null;
                  const railScrollHeight = railScroll ? Math.round(railScroll.scrollHeight) : null;
                  const railClientHeight = railScroll ? Math.round(railScroll.clientHeight) : null;
                  const railNoScroll =
                    railScrollHeight !== null && railClientHeight !== null
                      ? railScrollHeight <= railClientHeight + 1
                      : false;
                  let boostVisible = false;
                  if (boostBtn) {
                    const br = boostBtn.getBoundingClientRect();
                    boostVisible =
                      br.width > 0 && br.height > 0 && br.top >= sheetRect.top - 1 && br.bottom <= sheetRect.bottom + 1;
                  }
                  return {
                    rendered: true,
                    waitingCount,
                    primaryConflictRendered: Boolean(primaryConflict),
                    hasExtraContext: Boolean(extraContext),
                    extraContextItemCount: extraContext
                      ? extraContext.querySelectorAll(
                          ":scope > .sc2-mission-strip, :scope > .conflict-strip, :scope > .readied-line, :scope > .waiting-defense-line"
                        ).length
                      : 0,
                    extraContextText: extraContext?.querySelector("summary")?.textContent?.trim() ?? null,
                    withTwoWeaponsAndContext,
                    railScrollHeight,
                    railClientHeight,
                    railNoScroll,
                    boostVisible
                  };
                }, fixtures.layoutStressAgentId);
                conflictLeadShot = await captureScreenshot(
                  player1Page,
                  outDir,
                  `g1-agent-play-conflict-lead-${theme}-${vp.label}.png`
                );
              } finally {
                await gcPage
                  .evaluate(async msgId => {
                    await globalThis.game.messages.get(msgId)?.update?.({ "flags.spycraft2.superseded": false });
                  }, stressSetup.waitingMsgId)
                  .catch(() => {});
              }
              m.conflictLeading = conflictLead;
              m.conflictLeadingScreenshot = conflictLeadShot;

              const failures = [];
              if (!m.rendered) failures.push("Agent sheet did not render");
              if (!stressSetup.shakenActive || !m.shakenStampPresent) {
                failures.push(
                  `Shaken condition not active/rendered (active=${stressSetup.shakenActive}, stamp=${m.shakenStampPresent})`
                );
              }
              if (!m.waitingDefenseMatchesSeeded || !m.waitingDefenseButtonRendered) {
                failures.push(
                  `Precondition not observed: waiting defense not active/rendered on Agent Play (accessorIds=${JSON.stringify(m.waitingDefenseIds)}, buttonRendered=${m.waitingDefenseButtonRendered})`
                );
              }
              if (!m.hasContextLine || !m.hasExtraContext) {
                failures.push(
                  `Expected active mission + conflict + waiting defense context strip (context=${m.hasContextLine}, extra=${m.hasExtraContext})`
                );
              }
              if (m.baseBlocksOnly === null || m.baseBlocksOnly > 482) {
                failures.push(`base blocks height ${m.baseBlocksOnly}px > 482px`);
              }
              if (m.withTwoWeaponsAndContext === null || m.withTwoWeaponsAndContext > 594) {
                failures.push(
                  `base + context (2 weapons, defense leading) height ${m.withTwoWeaponsAndContext}px > 594px`
                );
              }
              if (!conflictLead?.rendered || !conflictLead.primaryConflictRendered || conflictLead.waitingCount !== 0) {
                failures.push(
                  `Precondition not observed: conflict-leading state not rendered (rendered=${conflictLead?.rendered}, primaryConflict=${conflictLead?.primaryConflictRendered}, waitingCount=${conflictLead?.waitingCount})`
                );
              }
              if (conflictLead?.extraContextItemCount !== 1) {
                failures.push(
                  `Expected exactly 1 waiting item (mission) in conflict-leading Agent Play state, got ${conflictLead?.extraContextItemCount}`
                );
              }
              if (
                conflictLead?.withTwoWeaponsAndContext === null ||
                conflictLead?.withTwoWeaponsAndContext === undefined ||
                conflictLead.withTwoWeaponsAndContext > 594
              ) {
                failures.push(
                  `base + context (2 weapons, conflict leading) height ${conflictLead?.withTwoWeaponsAndContext}px > 594px`
                );
              }
              if (conflictLead && !conflictLead.railNoScroll) {
                failures.push(
                  `rail scrolls in conflict-leading state (${conflictLead.railScrollHeight} > ${conflictLead.railClientHeight})`
                );
              }
              if (conflictLead && !conflictLead.boostVisible) {
                failures.push("Boost Defense control is not visible in conflict-leading state");
              }
              if (!m.railNoScroll) {
                failures.push(`rail scrolls (${m.railScrollHeight} > ${m.railClientHeight})`);
              }
              if (!m.boostVisible) {
                failures.push("Boost Defense control is not visible within the sheet rail");
              }
              if (m.weaponCount < 3) {
                failures.push(`expected >= 3 weapons on stress agent, got ${m.weaponCount}`);
              }

              return {
                status: failures.length === 0 ? "pass" : "fail",
                reason: failures.join("; "),
                evidence: { ...m, stressSetup },
                screenshot: shot
              };
            }
          );
        }
      }
    } finally {
      await setUiTheme(player1Page, "light", { waitForCanvas: true }).catch(() => {});
      await closeOpenWindows(player1Page).catch(() => {});
      await gcPage
        .evaluate(
          async ({ fx, setup }) => {
            const g = globalThis.game;
            const stressActor = g.actors.get(fx.layoutStressAgentId);
            if (stressActor?.statuses?.has?.("shaken-1")) {
              await stressActor.toggleStatusEffect("shaken-1", { active: false });
            }
            const conflicts = structuredClone(g.settings.get("spycraft2", "conflicts") ?? {});
            delete conflicts["accept-conflict-1"];
            await g.settings.set("spycraft2", "conflicts", conflicts);
            if (setup?.waitingMsgId) await g.messages.get(setup.waitingMsgId)?.delete?.();
            if (Number.isInteger(setup?.prevTurn)) {
              await g.combats.get(fx.combatId)?.update?.({ turn: setup.prevTurn });
            }
          },
          { fx: fixtures, setup: stressSetup }
        )
        .catch(() => {});
    }
  }

  // 4. GC Combat budgets by WIDTH:
  //    - 480px wide popouts (480x752 and 480x800): budget <= 626px
  //    - 300px wide sidebar GC Console: budget <= 692px
  const popoutSizes = [
    { label: "480x752", width: 480, height: 752, budget: 626 },
    { label: "480x800", width: 480, height: 800, budget: 626 }
  ];

  for (const size of popoutSizes) {
    await runCheck(
      report,
      only,
      {
        id: `g1-gc-combat-popout-${size.label}`,
        title: `GC Combat popout (${size.label}, 480px wide): <= ${size.budget}px, acting block + Delay/Ready + 6 rows visible`
      },
      async () => {
        await gcPage.setViewportSize({ width: 1366, height: 860 });
        await closeOpenWindows(gcPage);
        let origTurn = null;
        try {
          origTurn = await gcPage.evaluate(
            async ({ fx, width, height }) => {
              const combat = globalThis.game.combats.get(fx.combatId);
              const prevTurn = combat?.turn ?? null;
              const npcIdx = combat.turns.findIndex(c => c.actor?.type === "npc");
              if (npcIdx >= 0) await combat.update({ turn: npcIdx });
              const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
              const popout = await openGCConsole({ window: true });
              popout?.setPosition?.({ left: 40, top: 20, width, height });
              return prevTurn;
            },
            { fx: fixtures, width: size.width, height: size.height }
          );
          await gcPage.waitForTimeout(700);

          const m = await measureGcCombatSurface(gcPage, { selectorRoot: "popout", widthBudget: size.budget });
          const shot = await captureScreenshot(gcPage, outDir, `g1-gc-combat-${size.label}.png`);

          const failures = [];
          if (!m.rendered) failures.push("GC Console popout did not render");
          if (!m.actingVisible) failures.push("Acting block is not visible");
          if (!m.hasDelay || !m.hasReady) {
            failures.push(`Delay/Ready missing (delay=${m.hasDelay}, ready=${m.hasReady})`);
          }
          if (m.totalRows < 6) failures.push(`only ${m.totalRows} combatant rows rendered (expected >= 6)`);
          if (m.visibleRowCount < 6) {
            failures.push(`only ${m.visibleRowCount} combatant rows visible (expected >= 6)`);
          }
          if (m.throughSixRowsHeight === null || m.throughSixRowsHeight > size.budget) {
            failures.push(`height through 6 combatant rows ${m.throughSixRowsHeight}px > ${size.budget}px`);
          }

          return {
            status: failures.length === 0 ? "pass" : "fail",
            reason: failures.join("; "),
            evidence: m,
            screenshot: shot
          };
        } finally {
          if (Number.isInteger(origTurn)) {
            await gcPage
              .evaluate(
                async ({ combatId, turn }) => {
                  const combat = globalThis.game.combats.get(combatId);
                  if (combat && combat.turn !== turn) await combat.update({ turn });
                },
                { combatId: fixtures.combatId, turn: origTurn }
              )
              .catch(() => {});
          }
        }
      }
    );
  }

  // 4b. 300px-wide sidebar GC Console check (budget <= 692px)
  await runCheck(
    report,
    only,
    {
      id: "g1-gc-combat-sidebar-300px",
      title: "GC Combat sidebar console (300px wide): <= 692px, acting block + Delay/Ready + 6 rows visible"
    },
    async () => {
      await gcPage.setViewportSize({ width: 1366, height: 860 });
      await closeOpenWindows(gcPage);
      await expandSidebar(gcPage, "gc");
      await gcPage.evaluate(async () => {
        const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
        await openGCConsole({ window: false });
      });
      await gcPage.waitForTimeout(700);

      const m = await measureGcCombatSurface(gcPage, { selectorRoot: "sidebar", widthBudget: 692 });
      const shot = await captureScreenshot(gcPage, outDir, "g1-gc-combat-sidebar-300px.png");

      const failures = [];
      if (!m.rendered) failures.push("GC Console sidebar did not render");
      if (m.surfaceWidth < 280 || m.surfaceWidth > 320) {
        failures.push(`expected ~300px sidebar width, got ${m.surfaceWidth}px`);
      }
      if (!m.actingVisible) failures.push("Acting block is not visible");
      if (!m.hasDelay || !m.hasReady) failures.push(`Delay/Ready missing (delay=${m.hasDelay}, ready=${m.hasReady})`);
      if (m.totalRows < 6) failures.push(`only ${m.totalRows} combatant rows rendered (expected >= 6)`);
      if (m.visibleRowCount < 6) failures.push(`only ${m.visibleRowCount} combatant rows visible (expected >= 6)`);
      if (m.throughSixRowsHeight === null || m.throughSixRowsHeight > 692) {
        failures.push(`height through 6 combatant rows ${m.throughSixRowsHeight}px > 692px`);
      }

      return {
        status: failures.length === 0 ? "pass" : "fail",
        reason: failures.join("; "),
        evidence: m,
        screenshot: shot
      };
    }
  );

  // 4c. 12-combatant and 60-combatant auto-reveal in GC Combat
  await runCheck(
    report,
    only,
    {
      id: "g1-gc-combat-auto-reveal",
      title: "GC Combat auto-reveals the acting row in 12-combatant and 60-combatant fights"
    },
    async () => {
      await gcPage.setViewportSize({ width: 1366, height: 860 });
      await gcPage.evaluate(async () => {
        if (!globalThis.ui?.gc?.popout?.rendered) {
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const popout = await openGCConsole({ window: true });
          popout?.setPosition?.({ left: 40, top: 20, width: 480, height: 752 });
        }
      });
      await gcPage.waitForTimeout(500);

      const checkReveal = async targetTurnIndex => {
        await gcPage.evaluate(
          async ({ combatId, turnIdx }) => {
            const combat = globalThis.game.combats.get(combatId);
            await combat.update({ turn: turnIdx });
          },
          { combatId: fixtures.combatId, turnIdx: targetTurnIndex }
        );
        await gcPage.waitForTimeout(550);
        return gcPage.evaluate(() => {
          const el = globalThis.ui?.gc?.popout?.element;
          if (!el) return { found: false, popoutMissing: true };
          const activeRow = el.querySelector(
            ".gc-combat-order .is-current, .gc-order-row.is-current, .gc-combatant-row.current, [aria-current='true']"
          );
          const scroller = el.querySelector(".gc-combat-order, .gc-console-body");
          if (!activeRow || !scroller) return { found: false, popoutMissing: false };
          const rr = activeRow.getBoundingClientRect();
          const sr = scroller.getBoundingClientRect();
          return {
            found: true,
            popoutMissing: false,
            inView: rr.top >= sr.top - 4 && rr.bottom <= sr.bottom + 4,
            rowTop: Math.round(rr.top),
            rowBottom: Math.round(rr.bottom),
            scrollerTop: Math.round(sr.top),
            scrollerBottom: Math.round(sr.bottom)
          };
        });
      };

      const origTurn = await gcPage.evaluate(
        combatId => globalThis.game.combats.get(combatId)?.turn ?? 0,
        fixtures.combatId
      );
      const reveal12 = await checkReveal(10);

      let extraIds = [];
      let reveal60;
      try {
        extraIds = await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const npcId = fx.npcs.gradedStandard;
          const docs = Array.from({ length: 48 }, (_, i) => ({
            actorId: npcId,
            name: `Stress Guard ${i + 1}`,
            initiative: 5 - i * 0.05
          }));
          const created = await combat.createEmbeddedDocuments("Combatant", docs);
          return created.map(c => c.id);
        }, fixtures);
        await gcPage.waitForTimeout(400);

        reveal60 = await checkReveal(55);
      } finally {
        await gcPage
          .evaluate(
            async ({ combatId, ids, turn }) => {
              const combat = globalThis.game.combats.get(combatId);
              if (ids.length) await combat.deleteEmbeddedDocuments("Combatant", ids);
              await combat.update({ turn });
            },
            { combatId: fixtures.combatId, ids: extraIds, turn: origTurn }
          )
          .catch(() => {});
      }

      const ok = Boolean(reveal12.inView && reveal60.inView);
      const reason = ok
        ? ""
        : reveal12.popoutMissing || reveal60.popoutMissing
          ? "GC Console popout not found."
          : `Auto-reveal failed (12-combatant=${Boolean(reveal12.inView)}, 60-combatant=${Boolean(reveal60.inView)}).`;
      return {
        status: ok ? "pass" : "fail",
        reason,
        evidence: { reveal12, reveal60 }
      };
    }
  );

  // 4d. Real 300px Foundry Combat tracker sidebar check
  await runCheck(
    report,
    only,
    {
      id: "g1-combat-sidebar-300px",
      title: "Real 300px Foundry Combat sidebar renders cleanly without horizontal overflow"
    },
    async () => {
      await closeOpenWindows(gcPage);
      await expandSidebar(gcPage, "combat");
      const m = await gcPage.evaluate(() => {
        const sidebar = document.querySelector("#sidebar");
        const combatTab = document.querySelector("#combat, .combat-sidebar");
        const trackerList = combatTab?.querySelector(".combat-tracker, ol") ?? null;
        const r = combatTab?.getBoundingClientRect() ?? sidebar?.getBoundingClientRect();
        const rows = [...document.querySelectorAll("#combat .combatant, .combat-sidebar .combatant")];
        const maxRowRight = rows.reduce((max, row) => Math.max(max, row.getBoundingClientRect().right), 0);
        const overflowingRowCount = r ? rows.filter(row => row.getBoundingClientRect().right > r.right + 2).length : 0;
        return {
          width: r ? Math.round(r.width) : 0,
          tabRight: r ? Math.round(r.right) : 0,
          maxRowRight: Math.round(maxRowRight),
          overflowingRowCount,
          scrollWidth: combatTab ? Math.round(combatTab.scrollWidth) : 0,
          clientWidth: combatTab ? Math.round(combatTab.clientWidth) : 0,
          listFound: Boolean(trackerList),
          listScrollWidth: trackerList ? Math.round(trackerList.scrollWidth) : 0,
          listClientWidth: trackerList ? Math.round(trackerList.clientWidth) : 0,
          combatantsRendered: rows.length
        };
      });
      const shot = await captureScreenshot(gcPage, outDir, "g1-combat-sidebar-300px.png");
      const ok =
        m.width >= 280 &&
        m.width <= 320 &&
        m.combatantsRendered >= 12 &&
        m.listFound &&
        m.scrollWidth <= m.clientWidth + 4 &&
        m.listScrollWidth <= m.listClientWidth + 4 &&
        m.overflowingRowCount === 0;
      return {
        status: ok ? "pass" : "fail",
        reason: ok ? "" : `Combat sidebar layout issue: ${JSON.stringify(m)}`,
        evidence: m,
        screenshot: shot
      };
    }
  );

  // 5. NPC Play sheets (480x640, <= 536px, Weapons + Damage Save / Special health visible, zero Edit buttons)
  //    Tested in BOTH plain state (not flat-footed) AND flat-footed state (with real Dex/dodge loss recorded).
  const npcMatrix = [
    { id: "graded-standard", label: "Graded Standard NPC", actorId: fixtures.npcs.gradedStandard, special: false },
    {
      id: "ungraded-standard",
      label: "Ungraded Standard NPC",
      actorId: fixtures.npcs.ungradedStandard,
      special: false
    },
    { id: "special", label: "True Special NPC", actorId: fixtures.npcs.special, special: true },
    { id: "promoted", label: "Promoted NPC", actorId: fixtures.npcs.promoted, special: true },
    { id: "partner", label: "Animal Partner NPC", actorId: fixtures.npcs.partner, special: true }
  ];

  const npcStates = [
    { key: "flatfooted", label: "flat-footed (round 1 before acting)", round: 1, turn: 0, expectFlatFooted: true },
    { key: "plain", label: "plain (not flat-footed)", round: 2, turn: 0, expectFlatFooted: false }
  ];

  const anyNpcCheckSelected = npcStates.some(st =>
    npcMatrix.some(npc => matchesOnlyFilter(`g1-npc-play-${npc.id}-${st.key}`, only))
  );

  // Create a fresh temporary Combat for the NPC flat-footed/plain checks so the real start-of-combat
  // flat-footed hook (`flatFootedFights` runs once per Combat id) fires cleanly for all 5 NPC kinds,
  // and real `nextTurn()` stepping cleanly transitions every combatant to plain state in Round 2.
  let npcCombatId = fixtures.combatId;
  let createdTempNpcCombat = false;
  let plainDefenseByActorId = {};
  let npcSetupError = null;
  if (anyNpcCheckSelected) {
    try {
      const setupRes = await gcPage.evaluate(
        async ({ sceneId, p1SampleId, npcIds }) => {
          const g = globalThis.game;
          const scene = g.scenes.get(sceneId);
          if (!scene) throw new Error(`Tactical scene ${sceneId} not found.`);
          const tokens = [...scene.tokens];
          const leadAgentTok = tokens.find(t => t.actorId === p1SampleId);
          const npcToks = npcIds.map(id => tokens.find(t => t.actorId === id)).filter(Boolean);
          const participants = [leadAgentTok, ...npcToks].filter(Boolean);
          // Clear any leftover flat-footed status on those actors and record their real plain Defense
          // before starting the fresh fight so flat-footed loss can be compared against the true baseline.
          const plainDefense = {};
          for (const tok of participants) {
            if (tok.actor?.statuses?.has?.("flat-footed")) {
              await tok.actor.toggleStatusEffect("flat-footed", { active: false }).catch(() => {});
            }
          }
          await new Promise(r => setTimeout(r, 150));
          for (const tok of npcToks) {
            plainDefense[tok.actorId] = Number(tok.actor?.system?.defense?.total ?? NaN);
          }
          const fresh = await globalThis.Combat.create({ scene: scene.id, active: true });
          await fresh.createEmbeddedDocuments(
            "Combatant",
            participants.map((tok, idx) => ({
              tokenId: tok.id,
              sceneId: scene.id,
              actorId: tok.actorId,
              initiative: idx === 0 ? 40 : 20 - idx
            }))
          );
          await fresh.startCombat();
          await new Promise(r => setTimeout(r, 500));
          return { combatId: fresh.id, plainDefense };
        },
        {
          sceneId: fixtures.scenes.tactical,
          p1SampleId: fixtures.p1SampleId,
          npcIds: npcMatrix.map(n => n.actorId)
        }
      );
      if (setupRes?.combatId) {
        npcCombatId = setupRes.combatId;
        createdTempNpcCombat = true;
        plainDefenseByActorId = setupRes.plainDefense ?? {};
      }
    } catch (err) {
      npcSetupError = err;
    }
  }

  try {
    for (const state of npcStates) {
      const anyNpcSelected = npcMatrix.some(npc => matchesOnlyFilter(`g1-npc-play-${npc.id}-${state.key}`, only));
      if (!anyNpcSelected) continue;

      if (!state.expectFlatFooted && !npcSetupError) {
        // Step REAL turns through all of Round 1 (pressing twice per turn to confirm the End-Turn guard)
        // with a settle pause so every combatant's async `turnStart` hook clears `flat-footed` before Round 2.
        try {
          await gcPage.evaluate(async combatId => {
            const combat = globalThis.game.combats.get(combatId);
            if (!combat) return;
            const total = combat.turns.length;
            for (let step = 0; step < total * 2 + 4; step++) {
              if (combat.round >= 2) break;
              await combat.nextTurn();
              await new Promise(r => setTimeout(r, 180));
            }
          }, npcCombatId);
          await gcPage.waitForTimeout(500);
        } catch (err) {
          npcSetupError = err;
        }
      }

      for (const npc of npcMatrix) {
        await runCheck(
          report,
          only,
          {
            id: `g1-npc-play-${npc.id}-${state.key}`,
            title: `NPC Play sheet (${npc.label}, ${state.label}) at 480x640: <= 536px, Weapons + health visible, 0 Edit buttons`
          },
          async () => {
            if (npcSetupError) {
              return {
                status: "fail",
                reason: `NPC combat setup failed: ${npcSetupError.message ?? npcSetupError}`,
                evidence: { stack: String(npcSetupError.stack ?? "") }
              };
            }
            await closeOpenWindows(gcPage);
            // Open the live combatant's actor (synthetic token actor for unlinked NPCs) so combat flat-footed state applies.
            const targetUuid = await gcPage.evaluate(
              async ({ combatId, actorId }) => {
                const combat = globalThis.game.combats.get(combatId);
                const combatant = combat?.combatants?.find(c => c.actorId === actorId) ?? null;
                const actor = combatant?.actor ?? globalThis.game.actors.get(actorId);
                const sheet = await actor.sheet.render({ force: true });
                sheet?.setPosition?.({ left: 60, top: 30, width: 480, height: 640 });
                return actor.uuid;
              },
              { combatId: npcCombatId, actorId: npc.actorId }
            );
            await gcPage.waitForTimeout(500);

            const baselinePlainDefense = plainDefenseByActorId[npc.actorId] ?? null;
            const m = await gcPage.evaluate(
              async ({ uuid, expectSpecial, plainDef }) => {
                const actor = await globalThis.fromUuid(uuid);
                const el = actor?.sheet?.element;
                if (!el) return { rendered: false };
                const sheetBody = el.querySelector(".spycraft2-sheet.npc") ?? el.querySelector(".window-content");
                const top = sheetBody.getBoundingClientRect().top;
                const weapons = el.querySelector(".npc-weapons-block");
                const actions = el.querySelector(".npc-actions");
                const damageSave = el.querySelector(".npc-damage-save");
                const specialHealth = el.querySelector(".npc-special-health");
                const editBrowse = el.querySelectorAll('[data-action="browse"]').length;
                const editCreate = el.querySelectorAll('[data-action="createItem"]').length;
                const throughActionsHeight = actions ? Math.round(actions.getBoundingClientRect().bottom - top) : null;
                const weaponsVisible = Boolean(weapons && weapons.getBoundingClientRect().height > 0);
                const healthVisible = expectSpecial
                  ? Boolean(specialHealth && specialHealth.getBoundingClientRect().height > 0)
                  : Boolean(damageSave && damageSave.getBoundingClientRect().height > 0);

                const dexMod = Number(actor.system?.abilities?.dex?.mod ?? 0);
                const statusFlatFooted = Boolean(actor.statuses?.has?.("flat-footed"));
                const defenseCondVulnerable = Boolean(actor.system?.defenseConditions?.vulnerable);
                const stampLabels = [...el.querySelectorAll(".sc2-stamp")].map(s => s.textContent?.trim() ?? "");
                const flatFootedStamp = stampLabels.some(l => /^flat-footed$/i.test(l));
                const flatFooted = statusFlatFooted && defenseCondVulnerable && flatFootedStamp;

                const defenseTotal = Number(actor.system?.defense?.total ?? NaN);
                const dexLost = Math.max(0, Number(actor.system?.defenseConditions?.dexterityLost ?? 0));
                const dodgeLost = Math.max(
                  0,
                  Number(actor.system?.defense?.dodgeLost ?? actor.system?.defenseConditions?.dodgeLost ?? 0)
                );
                const expectedLoss = dexLost + dodgeLost;
                const defenseChipText =
                  [...el.querySelectorAll(".summary.play-only .sc2-chip")]
                    .map(c => c.textContent?.trim() ?? "")
                    .find(t => /^Defense\s+-?\d+$/i.test(t)) ?? null;
                const sheetDefense = defenseChipText ? Number(defenseChipText.replace(/^Defense\s+/i, "")) : null;
                const actualDefenseLoss =
                  Number.isFinite(plainDef) && Number.isFinite(defenseTotal) ? plainDef - defenseTotal : null;

                return {
                  rendered: true,
                  expectSpecial,
                  sheetWidth: Math.round(el.getBoundingClientRect().width),
                  sheetHeight: Math.round(el.getBoundingClientRect().height),
                  throughActionsHeight,
                  weaponsVisible,
                  healthVisible,
                  hasDamageSave: Boolean(damageSave),
                  hasSpecialHealth: Boolean(specialHealth),
                  editBrowse,
                  editCreate,
                  dexMod,
                  statusFlatFooted,
                  defenseCondVulnerable,
                  flatFootedStamp,
                  stampLabels,
                  flatFooted,
                  plainDefense: plainDef,
                  defenseTotal,
                  sheetDefense,
                  dexLost,
                  dodgeLost,
                  expectedLoss,
                  actualDefenseLoss
                };
              },
              { uuid: targetUuid, expectSpecial: npc.special, plainDef: baselinePlainDefense }
            );

            const shot = await captureScreenshot(gcPage, outDir, `g1-npc-${npc.id}-${state.key}.png`);
            const failures = [];
            if (!m.rendered) failures.push("NPC sheet did not render");
            if (m.sheetWidth < 460 || m.sheetWidth > 500) {
              failures.push(`NPC sheet width ${m.sheetWidth}px outside expected 460-500px`);
            }
            if (!Number.isFinite(m.defenseTotal) || m.sheetDefense !== m.defenseTotal) {
              failures.push(`Sheet displayed Defense (${m.sheetDefense}) != effective Defense (${m.defenseTotal})`);
            }
            if (state.expectFlatFooted) {
              if (!m.flatFooted) {
                failures.push(
                  `Precondition not observed: NPC was not flat-footed in Round 1 before acting (status=${m.statusFlatFooted}, vulnerable=${m.defenseCondVulnerable}, stamp=${m.flatFootedStamp})`
                );
              }
              if (m.actualDefenseLoss === null || m.actualDefenseLoss !== m.expectedLoss) {
                failures.push(
                  `Flat-footed Defense loss mismatch: plain=${m.plainDefense}, flatFooted=${m.defenseTotal}, actualLoss=${m.actualDefenseLoss}, expectedLoss=${m.expectedLoss} (dexLost=${m.dexLost}, dodgeLost=${m.dodgeLost})`
                );
              }
              if (m.dexMod > 0 && (m.dexLost <= 0 || (m.actualDefenseLoss ?? 0) < m.dexMod)) {
                failures.push(
                  `Flat-footed NPC with Dex mod +${m.dexMod} did not lose Dex to effective Defense (dexLost=${m.dexLost}, actualLoss=${m.actualDefenseLoss})`
                );
              }
            } else {
              if (m.statusFlatFooted || m.defenseCondVulnerable || m.flatFootedStamp) {
                failures.push(
                  `Precondition not observed: NPC remained flat-footed in plain (Round 2) state (status=${m.statusFlatFooted}, vulnerable=${m.defenseCondVulnerable}, stamp=${m.flatFootedStamp})`
                );
              }
              if (Number.isFinite(m.plainDefense) && m.defenseTotal !== m.plainDefense) {
                failures.push(
                  `Plain Round 2 Defense (${m.defenseTotal}) did not match baseline plain Defense (${m.plainDefense})`
                );
              }
            }
            if (m.throughActionsHeight === null || m.throughActionsHeight > 536) {
              failures.push(`height through .npc-actions ${m.throughActionsHeight}px > 536px`);
            }
            if (!m.weaponsVisible) failures.push("Weapons block not visible");
            if (!m.healthVisible) {
              failures.push(npc.special ? "Special health block not visible" : "Damage Save block not visible");
            }
            if (m.editBrowse > 0 || m.editCreate > 0) {
              failures.push(`Edit buttons visible in Play mode (browse=${m.editBrowse}, createItem=${m.editCreate})`);
            }

            return {
              status: failures.length === 0 ? "pass" : "fail",
              reason: failures.join("; "),
              evidence: m,
              screenshot: shot
            };
          }
        );
      }
    }
  } finally {
    if (createdTempNpcCombat && npcCombatId) {
      await gcPage
        .evaluate(
          async ({ tempId, mainId, sceneId, actorIds }) => {
            await globalThis.game.combats.get(tempId)?.delete?.();
            await globalThis.game.combats.get(mainId)?.activate?.();
            const scene = globalThis.game.scenes.get(sceneId);
            for (const tok of scene?.tokens ?? []) {
              if (actorIds.includes(tok.actorId) && tok.actor?.statuses?.has?.("flat-footed")) {
                await tok.actor.toggleStatusEffect("flat-footed", { active: false }).catch(() => {});
              }
            }
          },
          {
            tempId: npcCombatId,
            mainId: fixtures.combatId,
            sceneId: fixtures.scenes.tactical,
            actorIds: [fixtures.p1SampleId, ...npcMatrix.map(n => n.actorId)]
          }
        )
        .catch(() => {});
    }
  }
  await closeOpenWindows(gcPage).catch(() => {});

  // 6. Chat card <= 230px on real 300px sidebar via a REAL system attack roll
  //    (long speaker name + generous-teammate source available + targeted NPC), recording viewer identity.
  await runCheck(
    report,
    only,
    {
      id: "g1-chat-card-300px",
      title: "Real system attack card <= 230px on real 300px sidebar (long name + 2 dice sources + inline Cover)"
    },
    async () => {
      await expandSidebar(gcPage, "chat");
      await expandSidebar(player1Page, "chat");

      // Rename Layout Stress Agent temporarily to a long speaker name, target Graded Dock Guard on canvas,
      // and execute a real attack roll via actor.rollAttack() with a forced non-threat/non-error d20 (10).
      let origIdentity = null;
      let tempState = null;
      try {
        await setForcedD20(gcPage, 10);
        origIdentity = await gcPage.evaluate(actorId => {
          const attacker = globalThis.game.actors.get(actorId);
          return attacker ? { origName: attacker.name, origCodename: attacker.system?.codename ?? "" } : null;
        }, fixtures.layoutStressAgentId);
        tempState = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          await attacker.update({
            name: "Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)",
            "system.codename": ""
          });

          const scene = g.scenes.get(fx.scenes.tactical);
          const targetDoc = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const targetPlaceable = globalThis.canvas?.tokens?.placeables?.find(t => t.id === targetDoc?.id);
          if (targetPlaceable) {
            targetPlaceable.setTarget(true, { user: g.user, releaseOthers: true });
          }
          const weapon =
            attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
            attacker.items.find(i => i.type === "weapon");
          if (!weapon) throw new Error("No weapon found on Layout Stress Agent for real attack roll.");

          const beforeIds = new Set([...g.messages.keys()]);
          // Open the real attack roll dialog with a normal-length target explicitly declared so the
          // posted card renders the target button, inline Cover picker, and both action-dice sources.
          void attacker.rollAttack(weapon, {
            target: targetDoc?.uuid ?? null,
            targetActorUuid: targetDoc?.actor?.uuid ?? null
          });

          let newMsg = null;
          let submittedDialog = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            if (!submittedDialog) {
              const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
              if (dlg) {
                const targetSel = dlg.querySelector(
                  'select[name="targetActorUuid"], select[name="target"], select[name="targetUuid"]'
                );
                if (targetSel && targetDoc) {
                  const opt = [...targetSel.options].find(
                    o =>
                      o.value === targetDoc.actor?.uuid ||
                      o.value === targetDoc.uuid ||
                      o.textContent.includes(targetDoc.name)
                  );
                  if (opt) {
                    targetSel.value = opt.value;
                    targetSel.dispatchEvent(new Event("change", { bubbles: true }));
                  }
                }
                const dlgSubmit = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
                if (dlgSubmit) {
                  dlgSubmit.click();
                  submittedDialog = true;
                }
              }
            }
            newMsg = [...g.messages.values()]
              .reverse()
              .find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
            if (newMsg) break;
          }

          return {
            msgId: newMsg?.id ?? null,
            weaponName: weapon.name
          };
        }, fixtures);

        await gcPage.waitForTimeout(600);
        await player1Page.waitForTimeout(600);

        const measureCard = async (page, viewer) =>
          page.evaluate(
            ({ id, viewerName }) => {
              const card = id ? document.querySelector(`.chat-message[data-message-id="${id}"]`) : null;
              if (!card) return { viewer: viewerName, found: false };
              card.scrollIntoView({ block: "end" });
              const r = card.getBoundingClientRect();
              const coverSelect = card.querySelector(".sc2-inline-cover, select");
              const primaryBtn = card.querySelector(".sc2-primary-action");
              const targetBtn = card.querySelector(
                '[data-action*="target" i], .sc2-target-link, .sc2-card-target, button[data-token-uuid], [data-sc2-target]'
              );
              const diceButtons = [...card.querySelectorAll("button")].filter(b =>
                /\b\d+\s+die\b|action die|teammate die|GC die/i.test(b.textContent)
              );
              const cardText = card.innerText ?? "";
              const hasTargetDeclared = Boolean(
                targetBtn || /\bat\s+Dock Guard/i.test(cardText) || /\bTarget:\s*/i.test(cardText)
              );
              return {
                viewer: viewerName,
                found: true,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                hasInlineCover: Boolean(coverSelect),
                hasPrimaryAction: Boolean(primaryBtn),
                hasTargetDeclared,
                hasTargetButton: Boolean(targetBtn),
                diceSourceCount: diceButtons.length,
                diceButtonLabels: diceButtons.map(b => b.textContent.trim())
              };
            },
            { id: tempState.msgId, viewerName: viewer }
          );

        const gcCard = await measureCard(gcPage, "GC1");
        const p1Card = await measureCard(player1Page, "Player1");
        const shot = await captureScreenshot(gcPage, outDir, "g1-chat-card-300px.png");

        // Save detailed breakdown (outerHTML, screenshot, and per-part top/height/margin/lineCount at 292px)
        // beside the report in gitignored outDir for #841 diagnosis.
        let breakdownPath = null;
        if (tempState.msgId && outDir) {
          const cardDiag = await gcPage.evaluate(id => {
            const card = document.querySelector(`.chat-message[data-message-id="${id}"]`);
            if (!card) return null;
            const cr = card.getBoundingClientRect();
            const parts = [];
            const walk = el => {
              const st = getComputedStyle(el);
              if (st.display === "none" || st.visibility === "hidden") return;
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return;
              const lh = parseFloat(st.lineHeight) || parseFloat(st.fontSize) * 1.2 || 16;
              const padV = (parseFloat(st.paddingTop) || 0) + (parseFloat(st.paddingBottom) || 0);
              const borV = (parseFloat(st.borderTopWidth) || 0) + (parseFloat(st.borderBottomWidth) || 0);
              const contentH = Math.max(0, r.height - padV - borV);
              const lineCount = Math.max(1, Math.round(contentH / lh));
              const tag = el.tagName.toLowerCase();
              const cls = [...el.classList].map(c => `.${c}`).join("");
              const label = `${tag}${cls}`;
              const text = (el.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 72);
              parts.push({
                part: label,
                top: Math.round((r.top - cr.top) * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                margin: `${st.marginTop} ${st.marginRight} ${st.marginBottom} ${st.marginLeft}`,
                lineCount,
                text
              });
              for (const child of el.children) walk(child);
            };
            walk(card);
            return {
              width: Math.round(cr.width * 10) / 10,
              height: Math.round(cr.height * 10) / 10,
              outerHTML: card.outerHTML,
              parts
            };
          }, tempState.msgId);

          if (cardDiag) {
            breakdownPath = path.join(outDir, "g1-chat-card-300px-breakdown.md");
            const rows = cardDiag.parts
              .map(
                p =>
                  `| \`${p.part.replace(/\|/g, "\\|")}\` | ${p.top}px | ${p.height}px | \`${p.margin}\` | ${p.lineCount} | ${p.text.replace(/\|/g, "\\|")} |`
              )
              .join("\n");
            const md = [
              "# Gate 1 Chat Card Layout Breakdown (GC1 view)",
              "",
              `- **Card dimensions:** ${cardDiag.width}px × ${cardDiag.height}px (budget: ≤ 230px)`,
              `- **Screenshot:** ${shot ? path.resolve(shot) : "none"}`,
              "",
              "## Visible Parts",
              "",
              "| Part | Top | Height | Margin (T R B L) | Lines | Text |",
              "|---|---:|---:|---|---:|---|",
              rows,
              "",
              "## Full `outerHTML`",
              "",
              "```html",
              cardDiag.outerHTML,
              "```",
              ""
            ].join("\n");
            fs.writeFileSync(breakdownPath, md, "utf8");
          }
        }

        const failures = [];
        if (!tempState.msgId || !gcCard.found) failures.push("Real system attack roll did not post an attack card");
        if (!gcCard.hasPrimaryAction) failures.push("Primary Resolve action button missing on attack card (GC1 view)");
        if (!gcCard.hasTargetDeclared) failures.push("Declared target missing on attack card (GC1 view)");
        if (!gcCard.hasInlineCover) failures.push("Inline Cover control missing on attack card (GC1 view)");
        if ((gcCard.diceSourceCount ?? 0) < 2) {
          failures.push(`expected >= 2 action-dice source buttons on card, found ${gcCard.diceSourceCount ?? 0}`);
        }
        if (gcCard.height > 230) failures.push(`GC1 card height ${gcCard.height}px > 230px`);
        if (!p1Card.found) failures.push("Attack card not found on Player1 client");
        else if (p1Card.height > 230) failures.push(`Player1 card height ${p1Card.height}px > 230px`);
        if (gcCard.width > 296)
          failures.push(`card width ${gcCard.width}px > 296px (expected real 292px sidebar width)`);

        return {
          status: failures.length === 0 ? "pass" : "fail",
          reason: failures.join("; "),
          evidence: { weaponName: tempState.weaponName, gcCard, p1Card, breakdownPath },
          screenshot: shot
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        if (origIdentity || tempState) {
          await gcPage
            .evaluate(
              async ({ fx, ident, st }) => {
                const g = globalThis.game;
                const attacker = g.actors.get(fx.layoutStressAgentId);
                if (attacker && ident) {
                  await attacker.update({ name: ident.origName, "system.codename": ident.origCodename });
                }
                if (st?.msgId) await g.messages.get(st.msgId)?.delete?.();
                for (const t of globalThis.canvas?.tokens?.placeables ?? []) {
                  t.setTarget(false, { user: g.user });
                }
              },
              { fx: fixtures, ident: origIdentity, st: tempState }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 6b & 6c. Deterministic Threat and Error chat card height checks (<= 230px at 292px sidebar width)
  //          using forced d20 faces (20 for Threat, 1 for Error — zero retries, unmodified weapon ranges).
  for (const variant of [
    {
      id: "g1-chat-card-300px-threat",
      title: "Real Threat attack card <= 230px on real 300px sidebar",
      mode: "threat",
      forcedFace: 20,
      expectedBadge: ".spycraft2-threat",
      shotName: "g1-chat-card-300px-threat.png"
    },
    {
      id: "g1-chat-card-300px-error",
      title: "Real Error attack card <= 230px on real 300px sidebar",
      mode: "error",
      forcedFace: 1,
      expectedBadge: ".spycraft2-error",
      shotName: "g1-chat-card-300px-error.png"
    }
  ]) {
    await runCheck(report, only, { id: variant.id, title: variant.title }, async () => {
      await expandSidebar(gcPage, "chat");
      let origIdentity = null;
      let cleanup = null;
      try {
        await setForcedD20(gcPage, variant.forcedFace);
        origIdentity = await gcPage.evaluate(actorId => {
          const attacker = globalThis.game.actors.get(actorId);
          return attacker ? { origName: attacker.name, origCodename: attacker.system?.codename ?? "" } : null;
        }, fixtures.layoutStressAgentId);
        cleanup = await gcPage.evaluate(
          async ({ fx }) => {
            const g = globalThis.game;
            const attacker = g.actors.get(fx.layoutStressAgentId);
            await attacker.update({
              name: "Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)",
              "system.codename": ""
            });
            const scene = g.scenes.get(fx.scenes.tactical);
            const targetDoc = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
            const targetPlaceable = globalThis.canvas?.tokens?.placeables?.find(t => t.id === targetDoc?.id);
            if (targetPlaceable) targetPlaceable.setTarget(true, { user: g.user, releaseOthers: true });

            const weapon =
              attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
              attacker.items.find(i => i.type === "weapon");

            const beforeIds = new Set([...g.messages.keys()]);
            void attacker.rollAttack(weapon, {
              target: targetDoc?.uuid ?? null,
              targetActorUuid: targetDoc?.actor?.uuid ?? null
            });
            let newMsg = null;
            let submitted = false;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 120));
              if (!submitted) {
                const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
                if (dlg) {
                  const targetSel = dlg.querySelector('select[name="targetTokenUuid"], select[name="target"]');
                  if (targetSel && targetDoc) {
                    const opt = [...targetSel.options].find(
                      o =>
                        o.value === targetDoc.uuid || o.value === targetDoc.id || o.textContent.includes(targetDoc.name)
                    );
                    if (opt) {
                      targetSel.value = opt.value;
                      targetSel.dispatchEvent(new Event("change", { bubbles: true }));
                    }
                  }
                }
                const dlgSubmit = dlg?.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
                if (dlgSubmit) {
                  dlgSubmit.click();
                  submitted = true;
                }
              }
              newMsg = [...g.messages.values()]
                .reverse()
                .find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
              if (newMsg) break;
            }
            const die = newMsg?.rolls?.[0]?.dice?.[0]?.total ?? null;
            return {
              matchedMsgId: newMsg?.id ?? null,
              die
            };
          },
          { fx: fixtures }
        );

        await gcPage.waitForTimeout(550);
        const measured = await gcPage.evaluate(
          ({ id, badgeSel }) => {
            const card = id ? document.querySelector(`.chat-log .chat-message[data-message-id="${id}"]`) : null;
            if (!card) return { found: false };
            card.scrollIntoView({ block: "end" });
            const r = card.getBoundingClientRect();
            const buttons = [...card.querySelectorAll(".roll-controls button")].map(b => b.textContent.trim());
            const cardText = card.innerText ?? "";
            const targetBtn = card.querySelector(
              '[data-action*="target" i], .sc2-target-link, .sc2-card-target, button[data-token-uuid], [data-sc2-target]'
            );
            const coverSelect = card.querySelector(".sc2-inline-cover, select");
            const diceSourceCount = [...card.querySelectorAll("button")].filter(b =>
              /\b\d+\s+die\b|spend dice|action die|teammate die|GC die/i.test(b.textContent)
            ).length;
            return {
              found: true,
              width: Math.round(r.width * 10) / 10,
              height: Math.round(r.height * 10) / 10,
              hasExpectedBadge: Boolean(card.querySelector(badgeSel)),
              hasConfirmControl: Boolean(card.querySelector('button[data-roll-control="confirmControl"]')),
              hasTargetDeclared: Boolean(targetBtn || /\bat\s+Dock Guard|\bTarget:|Resolve vs Defense/i.test(cardText)),
              hasInlineCover: Boolean(coverSelect || buttons.some(b => /Cover/i.test(b))),
              hasPrimaryAction: Boolean(
                card.querySelector(".sc2-primary-action, button[data-roll-control='resolveAttack']")
              ),
              diceSourceCount,
              hasCompactRow: Boolean(card.querySelector(".sc2-spend-close-row")),
              buttons
            };
          },
          { id: cleanup.matchedMsgId, badgeSel: variant.expectedBadge }
        );
        const shot = await captureScreenshot(gcPage, outDir, variant.shotName);

        const failures = [];
        if (!cleanup.matchedMsgId || !measured.found) {
          failures.push(`Could not obtain a real ${variant.mode} attack card (forced d20=${variant.forcedFace})`);
        } else {
          if (cleanup.die !== variant.forcedFace) {
            failures.push(`Expected forced d20=${variant.forcedFace}, got ${cleanup.die}`);
          }
          if (!measured.hasExpectedBadge) failures.push(`Expected ${variant.mode} badge missing on card`);
          if (!measured.hasConfirmControl) {
            failures.push(`Expected confirmControl button missing on ${variant.mode} card`);
          }
          if (!measured.hasTargetDeclared) failures.push(`Declared target missing on ${variant.mode} card`);
          if (!measured.hasInlineCover) failures.push(`Inline Cover control missing on ${variant.mode} card`);
          if (measured.width < 270 || measured.width > 296) {
            failures.push(`card width ${measured.width}px outside expected 270-296px sidebar width`);
          }
          if (measured.height > 230) failures.push(`GC1 ${variant.mode} card height ${measured.height}px > 230px`);
        }
        return {
          status: failures.length === 0 ? "pass" : "fail",
          reason: failures.join("; "),
          evidence: { forcedFace: variant.forcedFace, die: cleanup.die, measured },
          screenshot: shot
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        if (origIdentity || cleanup) {
          await gcPage
            .evaluate(
              async ({ fx, ident, st }) => {
                const g = globalThis.game;
                const attacker = g.actors.get(fx.layoutStressAgentId);
                if (attacker && ident) {
                  await attacker.update({ name: ident.origName, "system.codename": ident.origCodename });
                }
                if (st?.matchedMsgId)
                  await g.messages
                    .get(st.matchedMsgId)
                    ?.delete?.()
                    .catch(() => {});
                for (const t of globalThis.canvas?.tokens?.placeables ?? []) {
                  t.setTarget(false, { user: g.user });
                }
              },
              { fx: fixtures, ident: origIdentity, st: cleanup }
            )
            .catch(() => {});
        }
      }
    });
  }

  // 7. Zero Spycraft-originated page errors and console TypeErrors across Gate 1
  await runCheck(
    report,
    only,
    {
      id: "g1-zero-spycraft-pageerrors",
      title: "Zero Spycraft-originated page errors or console TypeErrors during Gate 1"
    },
    async () => {
      const spycraftPageErrors = report.pageErrors.filter(e => e.spycraftOriginated);
      const spycraftConsoleErrors = report.consoleErrors.filter(e => e.spycraftOriginated);
      const allConsoleTypeErrors = report.consoleErrors.filter(e => e.isTypeError);
      const ok = spycraftPageErrors.length === 0 && spycraftConsoleErrors.length === 0;
      return {
        status: ok ? "pass" : "fail",
        reason: ok
          ? ""
          : `${spycraftPageErrors.length} Spycraft pageerror(s) and ${spycraftConsoleErrors.length} Spycraft console error(s) captured.`,
        evidence: {
          spycraftPageErrorCount: spycraftPageErrors.length,
          spycraftConsoleErrorCount: spycraftConsoleErrors.length,
          totalPageErrors: report.pageErrors.length,
          totalConsoleTypeErrors: allConsoleTypeErrors.length,
          spycraftPageErrors,
          spycraftConsoleErrors,
          consoleTypeErrorsSample: allConsoleTypeErrors.slice(0, 10)
        }
      };
    }
  );
}
