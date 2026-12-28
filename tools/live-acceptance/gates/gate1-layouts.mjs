/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 1: Live Layouts & Environment Matrix (#834).
 *
 * Covers:
 * - Empty world x noCanvas: true/false + Welcome Tour / setup modal overlap
 * - Core-only control (explicitly reported as not-tested if no core-only system is installed)
 * - Real requestSkillCheck() dialog & posted request card
 * - Agent Play layout budgets (base <= 482px, base+context <= 594px with mission + conflict +
 *   waiting defense + Shaken + 3rd weapon below the fold, .rail-scroll no-scroll, Boost Defense visible)
 *   across light/dark themes and 1280x720 + 1366x768 viewports
 * - GC Combat popouts (480x752 <= 626px, 480x800 <= 692px, acting block + card step + Delay/Ready +
 *   6 rows visible, 12- and 60-combatant auto-reveal) and real 300px Combat/Console sidebar
 * - NPC Play sheets (480x640, <= 536px, Weapons + Damage Save/Special health visible, zero Edit buttons)
 *   across Graded Standard, Ungraded Standard, True Special, Promoted, and Animal Partner
 * - Chat cards on real 300px sidebar (<= 230px with long name + 2 dice sources + inline Cover)
 * - Zero Spycraft-originated page errors
 */
import { addCheck } from "../lib/report.mjs";
import { matchesOnlyFilter } from "../lib/cli.mjs";
import {
  captureScreenshot,
  closeOpenWindows,
  detectTourOrModalOverlap,
  dismissWelcomeTourAndModals,
  expandSidebar,
  openClient,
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
  } catch (err) {
    addCheck(report, {
      gate,
      id,
      title,
      status: "fail",
      reason: err?.message ?? String(err),
      evidence: { stack: String(err?.stack ?? "").slice(0, 600) },
      durationMs: Date.now() - t0
    });
  }
}

/** Run pre-seed empty-world checks (noCanvas: true & noCanvas: false) before fixtures are created. */
export async function runGate1EmptyWorldChecks({ browser, baseUrl, report, outDir, only }) {
  await runCheck(
    report,
    only,
    {
      id: "g1-empty-world-nocanvas-matrix",
      title: "Empty world loads cleanly under noCanvas=true and noCanvas=false without Spycraft page errors"
    },
    async () => {
      const beforeErrors = report.pageErrors.filter(e => e.spycraftOriginated).length;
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

      const afterErrors = report.pageErrors.filter(e => e.spycraftOriginated).length;
      const newSpycraftErrors = afterErrors - beforeErrors;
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
          : `Empty world check failed (noCanvasApplied=${noCanvasApplied}, newSpycraftErrors=${newSpycraftErrors}).`,
        evidence: { ...results, noCanvasApplied, newSpycraftErrors }
      };
    }
  );

  await runCheck(
    report,
    only,
    {
      id: "g1-core-only-control",
      title: "Core-only Foundry control world comparison"
    },
    async () => ({
      status: "not-tested",
      reason:
        "Foundry v14 requires a game system manifest to launch a world; no separate core-only dummy system is staged in this suite. Confirm with PM whether to stage a minimal synthetic system manifest for core-only control."
    })
  );
}

/** Run populated-world Gate 1 layout checks against live GC1 and Player1 clients. */
export async function runGate1PopulatedChecks({ gcPage, player1Page, fixtures, report, outDir, only }) {
  await unpauseGame(gcPage);

  // 1. Welcome Tour / setup modal overlap check before dismissing.
  await runCheck(
    report,
    only,
    {
      id: "g1-welcome-tour-overlap",
      title: "Welcome Tour and setup modal overlap check"
    },
    async () => {
      const gcOverlapBefore = await detectTourOrModalOverlap(gcPage);
      const p1OverlapBefore = await detectTourOrModalOverlap(player1Page);
      const shot = await captureScreenshot(gcPage, outDir, "g1-welcome-tour-gc.png");

      await dismissWelcomeTourAndModals(gcPage);
      await dismissWelcomeTourAndModals(player1Page);
      await gcPage.waitForTimeout(300);

      const gcOverlapAfter = await detectTourOrModalOverlap(gcPage);
      const p1OverlapAfter = await detectTourOrModalOverlap(player1Page);
      const cleanAfter =
        !gcOverlapAfter.tourVisible &&
        !gcOverlapAfter.setupModalVisible &&
        !p1OverlapAfter.tourVisible &&
        !p1OverlapAfter.setupModalVisible;

      return {
        status: cleanAfter ? "pass" : "fail",
        reason: cleanAfter ? "" : "Welcome Tour or setup modal remained visible after dismissal.",
        evidence: { gcOverlapBefore, p1OverlapBefore, gcOverlapAfter, p1OverlapAfter },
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
      const beforeMsgs = await gcPage.evaluate(() => globalThis.game.messages.size);

      // Invoke real requestSkillCheck() from module/apps/gc/request-check.mjs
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

      // Submit the check request
      const submitBtn = gcPage
        .locator(
          'dialog[open] footer button[type="submit"], .application.dialog footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
        )
        .first();
      await submitBtn.click({ timeout: 5000 });
      await gcPage.waitForTimeout(1000);
      await closeOpenWindows(gcPage);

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
    }
  );

  // 3. Agent Play layout budgets (mission + conflict + waiting defense + Shaken + 3rd weapon below the fold)
  //    across both themes (light, dark) and both viewports (1280x720, 1366x768).
  const needsAgentPlay = VIEWPORTS.some(vp =>
    THEMES.some(th => matchesOnlyFilter(`g1-agent-play-${th}-${vp.label}`, only))
  );
  if (needsAgentPlay) {
    let stressSetup = null;
    try {
      // Prepare stress state on Layout Stress Agent:
      // - Active mission (already seeded)
      // - Active Dramatic Conflict involving Layout Stress Agent
      // - Active Shaken I condition on Layout Stress Agent
      // - Active waiting-defense attack message targeting Layout Stress Agent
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
              naturalDie: roll.dice?.[0]?.total ?? 10,
              attackTarget: {
                actorUuid: stressActor.uuid,
                tokenUuid: stressTok?.uuid ?? null,
                name: stressActor.name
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

      for (const theme of THEMES) {
        await setUiTheme(player1Page, theme, { waitForCanvas: true });
        for (const vp of VIEWPORTS) {
          await runCheck(
            report,
            only,
            {
              id: `g1-agent-play-${theme}-${vp.label}`,
              title: `Agent Play layout (${theme}, ${vp.label}): base<=482, +context<=594, rail no-scroll, Boost Defense visible`
            },
            async () => {
              await player1Page.setViewportSize({ width: vp.width, height: vp.height });
              await closeOpenWindows(player1Page);
              await player1Page.evaluate(async actorId => {
                const actor = globalThis.game.actors.get(actorId);
                await actor.sheet.render({ force: true });
              }, fixtures.layoutStressAgentId);
              await player1Page.waitForTimeout(700);

              const m = await player1Page.evaluate(actorId => {
                const actor = globalThis.game.actors.get(actorId);
                const el = actor?.sheet?.element;
                if (!el) return { rendered: false };
                const sheetRect = el.getBoundingClientRect();
                const dash = el.querySelector(".play-dashboard");
                const railScroll = el.querySelector(".rail-scroll");
                const boostBtn = el.querySelector('[data-action="boostDefense"]');
                const weapons = [...el.querySelectorAll(".dashboard-weapons .sc2-weapon")];
                const skills = el.querySelector(".dashboard-skills");
                const contextEl = el.querySelector(".play-context-line, .play-context, .sc2-play-context");
                const extraContext = el.querySelector(".sc2-extra-context");
                const primaryActions = el.querySelectorAll(".play-dashboard .sc2-primary-action").length;

                const dashTop = dash ? dash.getBoundingClientRect().top : 0;
                const thirdWeaponRect = weapons[2] ? weapons[2].getBoundingClientRect() : null;
                const thirdWeaponHeight = thirdWeaponRect ? thirdWeaponRect.height : 0;
                const skillsBottom = skills ? skills.getBoundingClientRect().bottom : 0;
                const contextHeight = contextEl ? contextEl.getBoundingClientRect().height : 0;
                const extraHeight = extraContext ? extraContext.getBoundingClientRect().height : 0;

                const withTwoWeaponsAndContext =
                  skills && dash ? Math.round(skillsBottom - dashTop - thirdWeaponHeight) : null;
                const withThreeWeaponsAndContext = skills && dash ? Math.round(skillsBottom - dashTop) : null;
                const baseBlocksOnly =
                  withTwoWeaponsAndContext !== null
                    ? Math.round(withTwoWeaponsAndContext - contextHeight - extraHeight)
                    : null;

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
                  withTwoWeaponsAndContext,
                  withThreeWeaponsAndContext,
                  railScrollHeight,
                  railClientHeight,
                  railNoScroll,
                  boostVisible,
                  hasContextLine: Boolean(contextEl || extraContext),
                  hasExtraContext: Boolean(extraContext),
                  extraContextText: extraContext?.querySelector("summary")?.textContent?.trim() ?? null,
                  shakenStampPresent: Boolean(el.querySelector(".sc2-stamp"))
                };
              }, fixtures.layoutStressAgentId);

              const shot = await captureScreenshot(player1Page, outDir, `g1-agent-play-${theme}-${vp.label}.png`);

              const failures = [];
              if (!m.rendered) failures.push("Agent sheet did not render");
              if (!stressSetup.shakenActive || !m.shakenStampPresent) {
                failures.push(
                  `Shaken condition not active/rendered (active=${stressSetup.shakenActive}, stamp=${m.shakenStampPresent})`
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
                failures.push(`base + context (2 weapons) height ${m.withTwoWeaponsAndContext}px > 594px`);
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

  // 4. GC Combat popouts (480x752 <= 626px, 480x800 <= 692px) + 12/60-combatant auto-reveal + 300px sidebar
  const popoutSizes = [
    { label: "480x752", width: 480, height: 752, budget: 626 },
    { label: "480x800", width: 480, height: 800, budget: 692 }
  ];

  for (const size of popoutSizes) {
    await runCheck(
      report,
      only,
      {
        id: `g1-gc-combat-popout-${size.label}`,
        title: `GC Combat popout (${size.label}): <= ${size.budget}px, acting block + Delay/Ready + 6 rows visible`
      },
      async () => {
        await gcPage.setViewportSize({ width: 1366, height: 860 });
        await closeOpenWindows(gcPage);
        // Set turn to an NPC so acting block has weapons + Delay/Ready + Turn actions
        await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const npcIdx = combat.turns.findIndex(c => c.actor?.type === "npc");
          if (npcIdx >= 0) await combat.update({ turn: npcIdx });
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const popout = await openGCConsole({ window: true });
          popout?.setPosition?.({ left: 40, top: 20, width: 480, height: 752 });
        }, fixtures);
        await gcPage.waitForTimeout(700);
        await gcPage.evaluate(
          ({ width, height }) => {
            const popout = globalThis.ui?.gc?.popout;
            popout?.setPosition?.({ left: 40, top: 20, width, height });
          },
          { width: size.width, height: size.height }
        );
        await gcPage.waitForTimeout(450);

        const m = await gcPage.evaluate(() => {
          const popout = globalThis.ui?.gc?.popout;
          const el = popout?.element;
          if (!el) return { rendered: false };
          const body = el.querySelector(".gc-console-body");
          const bodyRect = body?.getBoundingClientRect();
          const acting = el.querySelector(".gc-acting");
          const actingRect = acting?.getBoundingClientRect();
          const delayBtn = el.querySelector('[data-action="actingDelay"], [data-action="delayAction"]');
          const readyBtn = el.querySelector('[data-action="actingReady"], [data-action="readyAction"]');
          const rows = [...el.querySelectorAll(".gc-combat-order li, .gc-order-row, .gc-combatant-row")];
          const visibleRows = rows.filter(r => {
            const rr = r.getBoundingClientRect();
            return bodyRect && rr.height > 0 && rr.top >= bodyRect.top - 2 && rr.bottom <= bodyRect.bottom + 2;
          });
          const sixthRowBottom = rows[5] ? rows[5].getBoundingClientRect().bottom : null;
          const contentTop = bodyRect ? bodyRect.top : 0;
          const throughSixRowsHeight = sixthRowBottom !== null ? Math.round(sixthRowBottom - contentTop) : null;

          // Also check Delay/Ready by text fallback
          const allButtons = [...el.querySelectorAll("button")].map(b => b.textContent.trim());
          const hasDelay = Boolean(delayBtn) || allButtons.some(t => /\bDelay\b/i.test(t));
          const hasReady = Boolean(readyBtn) || allButtons.some(t => /\bReady\b/i.test(t));

          return {
            rendered: true,
            popoutWidth: Math.round(el.getBoundingClientRect().width),
            popoutHeight: Math.round(el.getBoundingClientRect().height),
            bodyHeight: bodyRect ? Math.round(bodyRect.height) : null,
            actingVisible: Boolean(actingRect && actingRect.height > 0),
            hasDelay,
            hasReady,
            totalRows: rows.length,
            visibleRowCount: visibleRows.length,
            throughSixRowsHeight
          };
        });

        const shot = await captureScreenshot(gcPage, outDir, `g1-gc-combat-${size.label}.png`);
        const failures = [];
        if (!m.rendered) failures.push("GC Console popout did not render");
        if (!m.actingVisible) failures.push("Acting block is not visible");
        if (!m.hasDelay || !m.hasReady) failures.push(`Delay/Ready missing (delay=${m.hasDelay}, ready=${m.hasReady})`);
        if (m.visibleRowCount < 6) failures.push(`only ${m.visibleRowCount} combat rows visible (expected >= 6)`);
        if (m.throughSixRowsHeight !== null && m.throughSixRowsHeight > size.budget) {
          failures.push(`height through 6 rows ${m.throughSixRowsHeight}px > ${size.budget}px`);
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

  // 4b. 12-combatant and 60-combatant auto-reveal in GC Combat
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

      const reveal12 = await checkReveal(10);

      // Temporarily add 48 extra combatants to test 60-combatant auto-reveal, then clean them up.
      const extraIds = await gcPage.evaluate(async fx => {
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

      let reveal60;
      try {
        reveal60 = await checkReveal(55);
      } finally {
        await gcPage.evaluate(
          async ({ combatId, ids }) => {
            const combat = globalThis.game.combats.get(combatId);
            if (ids.length) await combat.deleteEmbeddedDocuments("Combatant", ids);
            await combat.update({ turn: 0 });
          },
          { combatId: fixtures.combatId, ids: extraIds }
        );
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

  // 4c. Real 300px Combat / GC Console sidebar check
  await runCheck(
    report,
    only,
    {
      id: "g1-combat-sidebar-300px",
      title: "Real 300px Combat sidebar renders cleanly without horizontal overflow"
    },
    async () => {
      await closeOpenWindows(gcPage);
      await expandSidebar(gcPage, "combat");
      const m = await gcPage.evaluate(() => {
        const sidebar = document.querySelector("#sidebar");
        const combatTab = document.querySelector("#combat, .combat-sidebar");
        const r = combatTab?.getBoundingClientRect() ?? sidebar?.getBoundingClientRect();
        return {
          width: r ? Math.round(r.width) : 0,
          scrollWidth: combatTab ? Math.round(combatTab.scrollWidth) : 0,
          clientWidth: combatTab ? Math.round(combatTab.clientWidth) : 0,
          combatantsRendered: document.querySelectorAll("#combat .combatant, .combat-sidebar .combatant").length
        };
      });
      const shot = await captureScreenshot(gcPage, outDir, "g1-combat-sidebar-300px.png");
      const ok = m.width >= 280 && m.width <= 320 && m.combatantsRendered >= 12 && m.scrollWidth <= m.clientWidth + 4;
      return {
        status: ok ? "pass" : "fail",
        reason: ok ? "" : `Combat sidebar layout issue: ${JSON.stringify(m)}`,
        evidence: m,
        screenshot: shot
      };
    }
  );

  // 5. NPC Play sheets (480x640, <= 536px, Weapons + Damage Save / Special health visible, zero Edit buttons)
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

  for (const npc of npcMatrix) {
    await runCheck(
      report,
      only,
      {
        id: `g1-npc-play-${npc.id}`,
        title: `NPC Play sheet (${npc.label}) at 480x640: <= 536px, Weapons + health visible, 0 Edit buttons`
      },
      async () => {
        await closeOpenWindows(gcPage);
        await gcPage.evaluate(async actorId => {
          const actor = globalThis.game.actors.get(actorId);
          const sheet = await actor.sheet.render({ force: true });
          sheet?.setPosition?.({ left: 60, top: 30, width: 480, height: 640 });
        }, npc.actorId);
        await gcPage.waitForTimeout(550);

        const m = await gcPage.evaluate(
          ({ actorId, expectSpecial }) => {
            const actor = globalThis.game.actors.get(actorId);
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
              editCreate
            };
          },
          { actorId: npc.actorId, expectSpecial: npc.special }
        );

        const shot = await captureScreenshot(gcPage, outDir, `g1-npc-${npc.id}.png`);
        const failures = [];
        if (!m.rendered) failures.push("NPC sheet did not render");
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
  await closeOpenWindows(gcPage);

  // 6. Chat card <= 230px on real 300px sidebar with long name + 2 dice sources + inline Cover
  await runCheck(
    report,
    only,
    {
      id: "g1-chat-card-300px",
      title: "Chat card <= 230px on real 300px sidebar (long name + 2 dice sources + inline Cover)"
    },
    async () => {
      await expandSidebar(gcPage, "chat");
      const msgId = await gcPage.evaluate(async fx => {
        const g = globalThis.game;
        const attacker = g.actors.get(fx.layoutStressAgentId);
        const target = g.actors.get(fx.npcs.gradedStandard);
        const scene = g.scenes.get(fx.scenes.tactical);
        const targetTok = [...scene.tokens].find(t => t.actorId === target.id);
        const roll = await new globalThis.Roll("1d20 + 7").evaluate();
        const msg = await globalThis.ChatMessage.create({
          speaker: {
            actor: attacker.id,
            alias: "Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)"
          },
          flavor: "Attack: Tactical 9mm pistol<br><small>Point blank: +1</small>",
          rolls: [roll],
          flags: {
            spycraft2: {
              checkKind: "attack",
              actorUuid: attacker.uuid,
              rawTotal: roll.total,
              naturalDie: roll.dice?.[0]?.total ?? 14,
              attackTarget: {
                actorUuid: target.uuid,
                tokenUuid: targetTok?.uuid ?? null,
                name: target.name
              },
              modifiers: [
                { id: "pb", label: "Point blank", value: 1, source: "map" },
                { id: "flank", label: "Flanking", value: 2, source: "map" },
                { id: "cover", label: "Cover", value: 4, source: "region" },
                { id: "range", label: "Range", value: -2, source: "map" }
              ]
            }
          }
        });
        return msg.id;
      }, fixtures);

      await gcPage.waitForTimeout(700);
      const m = await gcPage.evaluate(id => {
        const card = document.querySelector(`.chat-message[data-message-id="${id}"]`);
        if (!card) return { found: false };
        card.scrollIntoView({ block: "end" });
        const r = card.getBoundingClientRect();
        const coverSelect = card.querySelector(".sc2-inline-cover, select");
        const primaryBtn = card.querySelector(".sc2-primary-action");
        const diceButtons = card.querySelectorAll(
          '[data-roll-control*="Boost"], [data-roll-control*="Generous"], [data-roll-control*="Dice"], button'
        );
        const diceSourceCount = [...diceButtons].filter(b =>
          /action die|teammate die|GC die/i.test(b.textContent)
        ).length;
        return {
          found: true,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
          hasInlineCover: Boolean(coverSelect),
          hasPrimaryAction: Boolean(primaryBtn),
          diceSourceCount
        };
      }, msgId);

      const shot = await captureScreenshot(gcPage, outDir, "g1-chat-card-300px.png");
      await gcPage.evaluate(async id => {
        await globalThis.game.messages.get(id)?.delete?.();
      }, msgId);

      const failures = [];
      if (!m.found) failures.push("Posted attack card not found in chat sidebar");
      if (!m.hasPrimaryAction) failures.push("Primary Resolve action button missing on attack card");
      if (!m.hasInlineCover) failures.push("Inline Cover control missing on attack card");
      if ((m.diceSourceCount ?? 0) < 2) {
        failures.push(`expected >= 2 action-dice source buttons on card, found ${m.diceSourceCount ?? 0}`);
      }
      if (m.height > 230) failures.push(`card height ${m.height}px > 230px`);
      if (m.width > 305) failures.push(`card width ${m.width}px > 305px (expected ~300px sidebar)`);

      return {
        status: failures.length === 0 ? "pass" : "fail",
        reason: failures.join("; "),
        evidence: m,
        screenshot: shot
      };
    }
  );

  // 7. Zero Spycraft-originated page errors across Gate 1
  await runCheck(
    report,
    only,
    {
      id: "g1-zero-spycraft-pageerrors",
      title: "Zero Spycraft-originated page errors during Gate 1"
    },
    async () => {
      const spycraftErrors = report.pageErrors.filter(e => e.spycraftOriginated);
      return {
        status: spycraftErrors.length === 0 ? "pass" : "fail",
        reason:
          spycraftErrors.length === 0 ? "" : `${spycraftErrors.length} Spycraft-originated pageerror(s) captured.`,
        evidence: {
          spycraftErrorCount: spycraftErrors.length,
          totalPageErrors: report.pageErrors.length,
          totalConsoleErrors: report.consoleErrors.length,
          sample: spycraftErrors.slice(0, 5)
        }
      };
    }
  );
}
