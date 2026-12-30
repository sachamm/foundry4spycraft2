/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 4 (Part 2 — GC Budgets): Full Interaction Accounting (§3 of #834).
 *
 * Every activation uses real Playwright mouse/keyboard input on real GC Console,
 * sheet, chat card, and canvas controls; every click's effect is confirmed in
 * Foundry documents; missing preconditions always fail.
 */
import { createInteractionCounter, evaluateInteractionBudget } from "../lib/counters.mjs";
import { clearForcedD20, closeOpenWindows, resetFixtureHealth, setForcedD20, worldPointToScreen } from "../session.mjs";
import {
  clickRealNextTurn,
  clickTracked,
  mergeDomIntoCounter,
  readDomAccounting,
  runGate4Check,
  seedRealPriorAttack,
  selectTracked,
  startDomAccounting,
  targetTokenOnCanvas
} from "./gate4-helpers.mjs";

export const GATE4_GC_EXPECTED_CHECK_IDS = Object.freeze([
  "g4-gc-npc-miss-turn",
  "g4-gc-npc-hit-turn",
  "g4-gc-die-spend-and-next",
  "g4-gc-party-check-request-and-reply",
  "g4-gc-selected-check-request",
  "g4-gc-console-clock-advance",
  "g4-gc-story-scene-transition",
  "g4-gc-6target-blast",
  "g4-gc-3hit-burst-damage",
  "g4-gc-prepared-mob-and-placement",
  "g4-gc-suppressive-fire-and-maneuver"
]);

const DIALOG_OK_SEL = 'footer button[type="submit"]:not([data-action="cancel"]), footer button[data-action="ok"]';

async function verifyCheckReply(player1Page, { reqMsgId, reqId, p1Uuid, counterName, labelPrefix }) {
  const beforeReply = await player1Page.evaluate(() => [...globalThis.game.messages.keys()]);
  const replyBtn = player1Page
    .locator(`#chat .chat-log .chat-message[data-message-id="${reqMsgId}"] button`)
    .filter({ hasText: /Roll|Answer/i })
    .first();
  await replyBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  if ((await replyBtn.count()) === 0) return { missing: true };
  const p1Counter = createInteractionCounter(counterName);
  await startDomAccounting(player1Page);
  await clickTracked(player1Page, replyBtn, p1Counter, `${labelPrefix}-click`, { modifiers: ["Shift"] });
  await player1Page.waitForTimeout(450);
  const p1DlgBtn = player1Page.locator(`dialog[open]:not(.closing) ${DIALOG_OK_SEL}`).last();
  if ((await p1DlgBtn.count()) > 0 && (await p1DlgBtn.isVisible().catch(() => false))) {
    await clickTracked(player1Page, p1DlgBtn, p1Counter, `${labelPrefix}-submit`);
  }
  await player1Page
    .waitForFunction(
      ({ prev, rId, uuid }) => {
        const s = new Set(prev);
        return [...globalThis.game.messages.values()].some(
          m =>
            !s.has(m.id) &&
            m.flags?.spycraft2?.checkKind &&
            m.flags?.spycraft2?.checkRequestId === rId &&
            m.flags?.spycraft2?.actorUuid === uuid
        );
      },
      { prev: beforeReply, rId: reqId, uuid: p1Uuid },
      { timeout: 6000 }
    )
    .catch(() => {});
  const p1Eval = evaluateInteractionBudget(mergeDomIntoCounter(p1Counter, await readDomAccounting(player1Page)), {
    maxActivations: 2,
    requireNoMandatoryScroll: true
  });
  const replyCheck = await player1Page.evaluate(
    async ({ prev, mId, rId, uuid }) => {
      const { requestStatus } = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
      const s = new Set(prev);
      const msgs = [...globalThis.game.messages.values()].filter(
        m =>
          !s.has(m.id) &&
          m.flags?.spycraft2?.checkKind &&
          m.flags?.spycraft2?.checkRequestId === rId &&
          m.flags?.spycraft2?.actorUuid === uuid
      );
      const reqMsg = globalThis.game.messages.get(mId);
      const p1Row = (reqMsg ? requestStatus(reqMsg) : []).find(r => r.uuid === uuid) ?? null;
      return { ids: msgs.map(m => m.id), p1Rolled: Boolean(p1Row?.rolled) };
    },
    { prev: beforeReply, mId: reqMsgId, rId: reqId, uuid: p1Uuid }
  );
  return { missing: false, p1Eval, replies: replyCheck.ids, p1Rolled: replyCheck.p1Rolled };
}

async function restoreCombatIfDeleted(page, savedCombat, cid) {
  if (!savedCombat) return null;
  return page
    .evaluate(
      async ({ cObj, id }) => {
        if (globalThis.game.combats.get(id)) return null;
        const clean = structuredClone(cObj);
        clean.round = 0;
        clean.turn = null;
        const recreated = await globalThis.Combat.create(clean);
        if (recreated) await recreated.startCombat();
        return recreated?.id ?? null;
      },
      { cObj: savedCombat, id: cid }
    )
    .catch(() => null);
}

async function clearCanvasSelection(page) {
  await page.evaluate(() => {
    globalThis.canvas?.hud?.token?.clear?.();
    globalThis.canvas?.tokens?.releaseAll?.();
  });
}

async function resetConsoleHeight(page) {
  await page
    .evaluate(() => {
      for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
        if (app.element?.classList?.contains("gc-console")) app.setPosition?.({ height: "auto" });
      }
    })
    .catch(() => {});
}

async function resetScroll(page, selector = ".gc-console, .gc-console *") {
  await page.evaluate(sel => {
    for (const el of document.querySelectorAll(sel)) if (el.scrollTop) el.scrollTop = 0;
  }, selector);
}

async function deleteMessages(page, ids) {
  for (const id of ids) await page.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
}

async function getStorySceneInPlay(page) {
  return page.evaluate(async () => {
    const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
    const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
    return storySceneInPlay(globalThis.game.settings.get("spycraft2", "mission"), getSceneState());
  });
}

/** Shift-click a named NPC weapon, submit any review dialog that opens, and resolve if not auto-resolved (fails if cover select is needed). */
async function runNpcWeaponTurnStep(
  gcPage,
  counter,
  { weaponId, weaponName, beforeIds, mode, labelPrefix, createdIds }
) {
  const atkBtn = gcPage.locator(`.spycraft2.sheet.npc [data-item-id="${weaponId}"] [data-action="rollAttack"]`).first();
  if ((await atkBtn.count()) === 0) {
    return { ok: false, reason: `Precondition not observed: ${weaponName} attack button missing.` };
  }
  await clickTracked(gcPage, atkBtn, counter, `${labelPrefix}-shift-attack`, { modifiers: ["Shift"] });
  await gcPage
    .waitForFunction(
      prev => {
        const s = new Set(prev);
        const hasMsg = [...globalThis.game.messages.values()].some(
          m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
        );
        const hasDlg = document.querySelectorAll("dialog[open]:not(.closing)").length > 0;
        return hasMsg || hasDlg;
      },
      beforeIds,
      { timeout: 6000 }
    )
    .catch(() => {});

  let dialogOpened = false;
  const rollDlgBtn = gcPage
    .locator(
      'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[data-action="roll"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
    )
    .last();
  if ((await rollDlgBtn.count()) > 0 && (await rollDlgBtn.isVisible().catch(() => false))) {
    dialogOpened = true;
    await clickTracked(gcPage, rollDlgBtn, counter, `${labelPrefix}-attack-dialog-roll`);
    await gcPage
      .waitForFunction(
        prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.values()].some(
            m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
          );
        },
        beforeIds,
        { timeout: 6000 }
      )
      .catch(() => {});
  }

  const atkInfo = await gcPage.evaluate(prev => {
    const s = new Set(prev);
    const m = [...globalThis.game.messages.values()]
      .reverse()
      .find(msg => !s.has(msg.id) && msg.flags?.spycraft2?.checkKind === "attack");
    return m
      ? {
          id: m.id,
          weaponName: m.flags?.spycraft2?.weaponName ?? m.flavor ?? "",
          flavor: String(m.flavor ?? ""),
          situationalModifier: Number(m.flags?.spycraft2?.situationalModifier ?? 0),
          resolved: Boolean(m.flags?.spycraft2?.attackResolution)
        }
      : null;
  }, beforeIds);
  if (!atkInfo) return { ok: false, reason: `Precondition not observed: ${mode} attack card did not post.` };
  createdIds.push(atkInfo.id);

  // Give quick auto-resolve a bounded window to land before deciding whether a manual Resolve click is needed,
  // so clicking Resolve never races a mid-flight auto-resolve that detaches the button from the DOM.
  if (!atkInfo.resolved) {
    await gcPage
      .waitForFunction(
        id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
        atkInfo.id,
        { timeout: 2500 }
      )
      .catch(() => {});
    atkInfo.resolved = await gcPage.evaluate(
      id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
      atkInfo.id
    );
  }

  if (!atkInfo.resolved) {
    // Clear-map fixture must have measured cover; fail if an unmeasured inline cover select is still needed!
    const coverSel = gcPage
      .locator(`#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] select.sc2-inline-cover`)
      .first();
    if ((await coverSel.count()) > 0 && (await coverSel.isVisible().catch(() => false))) {
      const val = await coverSel.inputValue().catch(() => "");
      if (val === "" || val === "unknown") {
        return { ok: false, reason: `Unmeasured cover select required on clear-map NPC attack ${atkInfo.id}.` };
      }
    }
    const resBtn = gcPage
      .locator(`#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] button.sc2-primary-action`)
      .filter({ hasText: /Resolve/i })
      .first();
    if ((await resBtn.count()) > 0 && (await resBtn.isVisible().catch(() => false))) {
      await clickTracked(gcPage, resBtn, counter, `${labelPrefix}-resolve`);
      await gcPage
        .waitForFunction(
          id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
          atkInfo.id,
          { timeout: 8000 }
        )
        .catch(() => {});
    } else {
      const nowResolved = await gcPage.evaluate(
        id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
        atkInfo.id
      );
      if (!nowResolved) {
        return { ok: false, reason: `Precondition not observed: Resolve button missing on ${atkInfo.id}.` };
      }
    }
  }
  return { ok: true, atkInfo, dialogOpened };
}

export async function runGate4GcBudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  // 1. GC: ordinary NPC miss turn (clear <= 3, overall <= 4; sameOrNone and freshTarget [#902] + Baton reach Cancel)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-npc-miss-turn",
      title: "GC ordinary NPC miss turn fits <= 3 clear / <= 4 overall (same/none and fresh target #902)"
    },
    async () => {
      const createdMsgIds = [];
      let batonReachCheck = null;
      const runMissPass = async mode => {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await setForcedD20(gcPage, 2);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard);
          if (guardIdx < 0) return { ok: false, reason: "Graded Standard NPC combatant missing." };
          await combat.update({ turn: guardIdx });
          await combat.turns[guardIdx]?.unsetFlag("spycraft2", "actions").catch(() => {});
          const expectedNextId = combat.turns[(guardIdx + 1) % combat.turns.length]?.id ?? null;
          const guardActor = combat.turns[guardIdx]?.actor ?? g.actors.get(fx.npcs.gradedStandard);
          const guardTok = scene.tokens.get(combat.turns[guardIdx]?.tokenId);
          const pistol = guardActor.items.find(i => i.type === "weapon" && /Service Pistol/i.test(i.name));
          const baton = guardActor.items.find(i => i.type === "weapon" && /Baton/i.test(i.name));
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          const otherTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          if (!pistol || !targetTok || !otherTok || !guardTok) {
            return { ok: false, reason: "Missing Service Pistol, guard, target, or alternate target." };
          }
          await guardTok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await targetTok.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await otherTok.update({ x: 500, y: 1300, elevation: 0 }, { animate: false, teleport: true });
          await targetTok.actor.update({ "system.defense.misc": 50 });
          return {
            ok: true,
            guardActorId: guardActor.id,
            guardActorUuid: guardActor.uuid,
            pistolId: pistol.id,
            pistolName: pistol.name,
            batonId: baton?.id ?? null,
            targetTokId: targetTok.id,
            otherTokId: otherTok.id,
            turnBefore: combat.turn,
            expectedNextId
          };
        }, fixtures);
        if (!setup.ok) return { ok: false, reason: setup.reason };

        // Seed real prior attack outside the count so sameOrNone & freshTarget are 100% order-independent!
        const priorId = await seedRealPriorAttack(gcPage, {
          actorId: setup.guardActorId,
          actorUuid: setup.guardActorUuid,
          weaponId: setup.pistolId,
          targetTokId: mode === "freshTarget" ? setup.otherTokId : setup.targetTokId,
          situationalMod: mode === "freshTarget" ? 2 : 0
        });
        if (priorId) createdMsgIds.push(priorId);
        await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          await combat?.combatant?.unsetFlag?.("spycraft2", "actions").catch(() => {});
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const pop = await openGCConsole({ window: true });
          pop?.setPosition?.({ left: 560, top: 20, height: 420 });
          const sheet = combat?.combatant?.actor?.sheet;
          await sheet?.render?.({ force: true });
          sheet?.setPosition?.({ left: 40, top: 20, height: 420 });
        }, fixtures);
        await gcPage.waitForTimeout(400);

        // One-time uncounted check: Baton at 10 ft opens reach prompt and Cancel spends nothing.
        if (mode === "sameOrNone" && setup.batonId) {
          const beforeBaton = await gcPage.evaluate(
            fx => ({
              msgCount: globalThis.game.messages.size,
              used: Number(
                globalThis.game.combats.get(fx.combatId)?.combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0
              )
            }),
            fixtures
          );
          await gcPage.evaluate(tid => {
            const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
            if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
          }, setup.targetTokId);
          const batonBtn = gcPage
            .locator(`.spycraft2.sheet.npc [data-item-id="${setup.batonId}"] [data-action="rollAttack"]`)
            .first();
          let reachOpened = false;
          if ((await batonBtn.count()) > 0) {
            await batonBtn.click({ modifiers: ["Shift"], timeout: 5000 });
            await gcPage.waitForTimeout(450);
            const dlg = gcPage.locator("dialog[open]:not(.closing)").last();
            if ((await dlg.count()) > 0 && (await dlg.isVisible().catch(() => false))) {
              reachOpened = true;
              const cancelBtn = dlg
                .locator('footer button[data-action="cancel"], footer button')
                .filter({ hasText: /Cancel/i })
                .first();
              if ((await cancelBtn.count()) > 0) await cancelBtn.click({ timeout: 4000 });
              await gcPage.waitForTimeout(250);
            }
          }
          const afterBaton = await gcPage.evaluate(
            fx => ({
              msgCount: globalThis.game.messages.size,
              used: Number(
                globalThis.game.combats.get(fx.combatId)?.combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0
              )
            }),
            fixtures
          );
          batonReachCheck = {
            reachOpened,
            spentNothing: afterBaton.msgCount === beforeBaton.msgCount && afterBaton.used === beforeBaton.used
          };
          await closeOpenWindows(gcPage);
          await gcPage.evaluate(() => {
            globalThis.canvas?.hud?.token?.clear?.();
            globalThis.canvas?.tokens?.releaseAll?.();
          });
          await gcPage.evaluate(async fx => {
            const g = globalThis.game;
            for (const t of [...(g.user?.targets ?? [])]) {
              t.setTarget?.(false, { user: g.user, releaseOthers: false });
            }
            g.user?.updateTokenTargets?.([]);
            const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
            const pop = await openGCConsole({ window: true });
            pop?.setPosition?.({ left: 560, top: 20, height: 420 });
            const sheet = g.combats.get(fx.combatId)?.combatant?.actor?.sheet;
            await sheet?.render?.({ force: true });
            sheet?.setPosition?.({ left: 40, top: 20, height: 420 });
          }, fixtures);
          await gcPage.waitForTimeout(350);
        }

        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter(`GC1-miss-${mode}`);
        await startDomAccounting(gcPage);

        // 1. Real canvas targeting gesture
        const tgtRes = await targetTokenOnCanvas(gcPage, setup.targetTokId, counter, "canvas-target-miss");
        if (!tgtRes.ok) return { ok: false, reason: tgtRes.reason };

        // 2-3. Shift-click named Service Pistol + Resolve if needed
        const stepRes = await runNpcWeaponTurnStep(gcPage, counter, {
          weaponId: setup.pistolId,
          weaponName: setup.pistolName,
          beforeIds,
          mode,
          labelPrefix: "miss",
          createdIds: createdMsgIds
        });
        if (!stepRes.ok) return stepRes;
        const { atkInfo, dialogOpened } = stepRes;

        // 4. Real Next turn click verifying exact next combatant
        const nextRes = await clickRealNextTurn(
          gcPage,
          counter,
          fixtures.combatId,
          setup.turnBefore,
          setup.expectedNextId,
          "miss-next-turn"
        );
        if (!nextRes.ok) return nextRes;

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const clearBudget = mode === "sameOrNone" ? 3 : 4;
        const evalRes = evaluateInteractionBudget(snap, {
          maxActivations: clearBudget,
          requireNoMandatoryScroll: true
        });
        const resolved = await gcPage.evaluate(
          mId => ({
            hasResolution: Boolean(mId && globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution),
            hit: Boolean(globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution?.hit)
          }),
          atkInfo.id
        );
        const weaponMatched = /Service Pistol/i.test(atkInfo.weaponName);
        const newTargetOnCard =
          /Ungraded Street Thug/i.test(atkInfo.flavor) && !/Promoted Field Lieutenant/i.test(atkInfo.flavor);
        const noStaleMod = atkInfo.situationalModifier !== 2 && !/situational.*\+2/i.test(atkInfo.flavor);
        return {
          ok:
            weaponMatched &&
            newTargetOnCard &&
            noStaleMod &&
            !dialogOpened &&
            resolved.hasResolution &&
            !resolved.hit &&
            evalRes.pass,
          mode,
          dialogOpened,
          newTargetOnCard,
          noStaleMod,
          activations: evalRes.measured.activations,
          maxActivations: clearBudget,
          evalRes
        };
      };

      try {
        const sameOrNone = await runMissPass("sameOrNone");
        const freshTarget = await runMissPass("freshTarget");
        const batonOk = Boolean(batonReachCheck?.reachOpened && batonReachCheck?.spentNothing);
        const ok = sameOrNone.ok && freshTarget.ok && batonOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `NPC miss turn budget check: sameOrNone=${sameOrNone.activations ?? "?"}/3 (ok=${sameOrNone.ok}, dlg=${sameOrNone.dialogOpened}), freshTarget=${freshTarget.activations ?? "?"}/4 (ok=${freshTarget.ok}, dlg=${freshTarget.dialogOpened}), batonReach=${batonOk}.`,
          evidence: { sameOrNone, freshTarget, batonReachCheck }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdMsgIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 2. GC: ordinary NPC hit turn (clear <= 5, overall <= 6; sameOrNone and freshTarget [#902])
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-npc-hit-turn",
      title: "GC ordinary NPC hit turn fits <= 5 clear / <= 6 overall (same/none and fresh target #902)"
    },
    async () => {
      const createdIds = [];
      const runHitPass = async mode => {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await setForcedD20(gcPage, 16);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard);
          if (guardIdx < 0) return { ok: false, reason: "Graded Standard NPC combatant missing." };
          await combat.update({ turn: guardIdx });
          await combat.turns[guardIdx]?.unsetFlag("spycraft2", "actions").catch(() => {});
          const expectedNextId = combat.turns[(guardIdx + 1) % combat.turns.length]?.id ?? null;
          const attacker = combat.turns[guardIdx]?.actor ?? g.actors.get(fx.npcs.gradedStandard);
          const pistol = attacker.items.find(i => i.type === "weapon" && /Service Pistol/i.test(i.name));
          const atkTok = scene.tokens.get(combat.turns[guardIdx]?.tokenId);
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          const otherTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          if (!pistol || !targetTok || !otherTok || !atkTok) {
            return { ok: false, reason: "Missing Service Pistol, attacker, target, or alternate target." };
          }
          await atkTok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await targetTok.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await otherTok.update({ x: 500, y: 1300, elevation: 0 }, { animate: false, teleport: true });
          await targetTok.actor.update({ "system.defense.misc": -40 });
          return {
            ok: true,
            attackerId: attacker.id,
            attackerUuid: attacker.uuid,
            weaponId: pistol.id,
            weaponName: pistol.name,
            targetTokId: targetTok.id,
            otherTokId: otherTok.id,
            prevVit: Number(targetTok.actor.system?.vitality?.value ?? 10),
            turnBefore: combat.turn,
            expectedNextId
          };
        }, fixtures);
        if (!setup.ok) return { ok: false, reason: setup.reason };

        // Real prior attack outside the count so sameOrNone & freshTarget are 100% order-independent!
        const priorId = await seedRealPriorAttack(gcPage, {
          actorId: setup.attackerId,
          actorUuid: setup.attackerUuid,
          weaponId: setup.weaponId,
          targetTokId: mode === "freshTarget" ? setup.otherTokId : setup.targetTokId,
          situationalMod: mode === "freshTarget" ? 2 : 0
        });
        if (priorId) createdIds.push(priorId);
        await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          await combat?.combatant?.unsetFlag?.("spycraft2", "actions").catch(() => {});
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const pop = await openGCConsole({ window: true });
          pop?.setPosition?.({ left: 560, top: 20, height: 420 });
          const sheet = combat?.combatant?.actor?.sheet;
          await sheet?.render?.({ force: true });
          sheet?.setPosition?.({ left: 40, top: 20, height: 420 });
        }, fixtures);
        await gcPage.waitForTimeout(400);

        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter(`GC1-hit-${mode}`);
        await startDomAccounting(gcPage);

        // 1. Real canvas targeting gesture
        const tgtRes = await targetTokenOnCanvas(gcPage, setup.targetTokId, counter, "canvas-target-hit");
        if (!tgtRes.ok) return { ok: false, reason: tgtRes.reason };

        // 2-3. Shift-click named Service Pistol + Resolve if needed
        const stepRes = await runNpcWeaponTurnStep(gcPage, counter, {
          weaponId: setup.weaponId,
          weaponName: setup.weaponName,
          beforeIds,
          mode,
          labelPrefix: "hit",
          createdIds
        });
        if (!stepRes.ok) return stepRes;
        const { atkInfo, dialogOpened } = stepRes;

        // 4. Roll damage
        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const dmgBtn = gcPage
          .locator(
            `#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] button:not([disabled]):not([aria-busy="true"])`
          )
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        await dmgBtn.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
        if ((await dmgBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: Roll damage button missing on ${atkInfo.id}.` };
        }
        await clickTracked(gcPage, dmgBtn, counter, "hit-roll-damage", { modifiers: ["Shift"] });
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
              );
            },
            beforeDmg,
            { timeout: 6000 }
          )
          .catch(() => {});
        const dmgMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")?.id ?? null
          );
        }, beforeDmg);
        if (!dmgMsgId) return { ok: false, reason: `Precondition not observed: ${mode} damage card did not post.` };
        createdIds.push(dmgMsgId);

        // 5. Apply damage
        const applyBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Apply/i })
          .first();
        await applyBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await applyBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: Apply button missing on ${dmgMsgId}.` };
        }
        await clickTracked(gcPage, applyBtn, counter, "hit-apply-damage");
        await gcPage
          .waitForFunction(
            ({ fx, tid, vit0, dId }) => {
              const vit = Number(
                globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ?? vit0
              );
              const applied = globalThis.game.messages.get(dId)?.flags?.spycraft2?.damageAppliedBy;
              return vit < vit0 && Boolean(applied && Object.keys(applied).length > 0);
            },
            { fx: fixtures, tid: setup.targetTokId, vit0: setup.prevVit, dId: dmgMsgId },
            { timeout: 8000 }
          )
          .catch(() => {});

        // 6. Real Next turn click verifying exact next combatant (brief settle after Apply so pendingDamageTarget clears)
        await gcPage.waitForTimeout(350);
        const nextRes = await clickRealNextTurn(
          gcPage,
          counter,
          fixtures.combatId,
          setup.turnBefore,
          setup.expectedNextId,
          "hit-next-turn"
        );
        if (!nextRes.ok) return nextRes;

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const clearBudget = mode === "sameOrNone" ? 5 : 6;
        const evalRes = evaluateInteractionBudget(snap, {
          maxActivations: clearBudget,
          requireNoMandatoryScroll: true
        });
        const vitAfter = await gcPage.evaluate(
          ({ fx, tid }) =>
            Number(
              globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ?? 0
            ),
          { fx: fixtures, tid: setup.targetTokId }
        );
        const weaponMatched = /Service Pistol/i.test(atkInfo.weaponName);
        const newTargetOnCard =
          /Promoted Field Lieutenant/i.test(atkInfo.flavor) && !/Ungraded Street Thug/i.test(atkInfo.flavor);
        const noStaleMod = atkInfo.situationalModifier !== 2 && !/situational.*\+2/i.test(atkInfo.flavor);
        return {
          ok:
            weaponMatched && newTargetOnCard && noStaleMod && !dialogOpened && vitAfter < setup.prevVit && evalRes.pass,
          mode,
          dialogOpened,
          newTargetOnCard,
          noStaleMod,
          prevVit: setup.prevVit,
          vitAfter,
          activations: evalRes.measured.activations,
          maxActivations: clearBudget,
          evalRes
        };
      };

      try {
        const sameOrNone = await runHitPass("sameOrNone");
        const freshTarget = await runHitPass("freshTarget");
        const ok = sameOrNone.ok && freshTarget.ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `NPC hit turn budget check: sameOrNone=${sameOrNone.activations ?? "?"}/5 (ok=${sameOrNone.ok}, dlg=${sameOrNone.dialogOpened}), freshTarget=${freshTarget.activations ?? "?"}/6 (ok=${freshTarget.ok}, dlg=${freshTarget.dialogOpened}).`,
          evidence: { sameOrNone, freshTarget }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        await deleteMessages(gcPage, createdIds);
      }
    }
  );

  // 3. GC: die spend on eligible card (<= 1), settled Next (<= 1), and GC dice confirm (<= 1)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-die-spend-and-next",
      title: "GC die spend (<= 1), settled Next (<= 1), and GC dice confirm (<= 1) each fit single-activation budgets"
    },
    async () => {
      let atkMsgId = null;
      let origPool = null;
      let origTurn = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await setForcedD20(gcPage, 10);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const prevPool = structuredClone(g.settings.get("spycraft2", "gcActionDice"));
          if (g.spycraft2?.gcDice?.initialize) {
            await g.spycraft2.gcDice.initialize({ playersPresent: 2, caliber: 2, replaceExisting: true });
          }
          const beforePool = Number(g.settings.get("spycraft2", "gcActionDice")?.value ?? 0);
          const attacker = g.actors.get(fx.npcs.special);
          const weapon = attacker.items.find(i => i.type === "weapon" && /Suppressed SMG/i.test(i.name));
          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, {});
          let mId = null;
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 120));
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
            if (m) {
              mId = m.id;
              break;
            }
          }
          const { markActionSpent } = await import("/systems/spycraft2/module/apps/gc/combat.mjs");
          const combat = g.combats.get(fx.combatId);
          const origTurn = combat?.turn ?? null;
          // Ensure a clean, single-token combatant (different from Special NPC attacker) is acting with full actions spent
          const p1Idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          if (p1Idx >= 0 && combat.turn !== p1Idx) await combat.update({ turn: p1Idx });
          const cur = combat.combatant;
          if (cur?.actor) {
            await markActionSpent(cur.actor, "full");
            await cur.setFlag("spycraft2", "actions", { round: combat.round, used: 2 });
          }
          const expectedNextId = combat.turns[(combat.turn + 1) % combat.turns.length]?.id ?? null;
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          const atkM = mId ? g.messages.get(mId) : null;
          const origTotal = Number(atkM?.flags?.spycraft2?.effectiveTotal ?? atkM?.rolls?.[0]?.total ?? 0);
          return { prevPool, beforePool, atkMsgId: mId, origTotal, origTurn, turnBefore: combat.turn, expectedNextId };
        }, fixtures);
        origPool = setup.prevPool;
        atkMsgId = setup.atkMsgId;
        origTurn = setup.origTurn;
        if (!atkMsgId)
          return { status: "fail", reason: "Precondition not observed: eligible NPC attack card did not post." };

        // Part A: GC die spend on card (<= 1)
        const boostBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /GC boost/i })
          .first();
        await boostBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await boostBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: GC boost button missing on NPC attack card." };
        }
        const spendCounter = createInteractionCounter("GC1-die-spend");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, boostBtn, spendCounter, "gc-boost-card");
        await gcPage
          .waitForFunction(
            ({ before, mId, prevTotal }) => {
              const poolNow = Number(globalThis.game.settings.get("spycraft2", "gcActionDice")?.value ?? before);
              const f = globalThis.game.messages.get(mId)?.flags?.spycraft2;
              return (
                poolNow < before &&
                Array.isArray(f?.gcBoosts) &&
                f.gcBoosts.length > 0 &&
                Number(f?.boostTotal ?? 0) > 0 &&
                Number(f?.effectiveTotal ?? 0) > prevTotal
              );
            },
            { before: setup.beforePool, mId: atkMsgId, prevTotal: setup.origTotal },
            { timeout: 6000 }
          )
          .catch(() => {});
        const spendEval = evaluateInteractionBudget(
          mergeDomIntoCounter(spendCounter, await readDomAccounting(gcPage)),
          { maxActivations: 1, requireNoMandatoryScroll: true }
        );
        const gcBoostResult = await gcPage.evaluate(mId => {
          const f = globalThis.game.messages.get(mId)?.flags?.spycraft2 ?? {};
          return {
            afterPool: Number(globalThis.game.settings.get("spycraft2", "gcActionDice")?.value ?? -1),
            gcBoosts: Array.isArray(f.gcBoosts) ? [...f.gcBoosts] : [],
            boostTotal: Number(f.boostTotal ?? 0),
            effectiveTotal: Number(f.effectiveTotal ?? 0)
          };
        }, atkMsgId);
        const afterPool = gcBoostResult.afterPool;

        // Part B: Settled Next (<= 1)
        const nextCounter = createInteractionCounter("GC1-settled-next");
        await startDomAccounting(gcPage);
        const nextRes = await clickRealNextTurn(
          gcPage,
          nextCounter,
          fixtures.combatId,
          setup.turnBefore,
          setup.expectedNextId,
          "settled-next-turn"
        );
        const nextEval = evaluateInteractionBudget(mergeDomIntoCounter(nextCounter, await readDomAccounting(gcPage)), {
          maxActivations: 1,
          requireNoMandatoryScroll: true
        });

        // Part C: GC dice confirm (<= 1) when session GC dice setup dialog is open
        await gcPage.evaluate(async () => {
          await globalThis.game.settings.set("spycraft2", "gcActionDice", {
            value: 0,
            session: null,
            caliber: null,
            playersPresent: null
          });
          const { setUpGCDice } = await import("/systems/spycraft2/module/services/gc-dice.mjs");
          void setUpGCDice({ playersPresent: 2, caliber: 2 });
        });
        const diceDlg = gcPage.locator("dialog[open]:not(.closing)").last();
        await diceDlg.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        const confirmDiceBtn = diceDlg.locator(DIALOG_OK_SEL).last();
        let diceConfirmed = false;
        const confirmCounter = createInteractionCounter("GC1-dice-confirm");
        await startDomAccounting(gcPage);
        if ((await confirmDiceBtn.count()) > 0 && (await confirmDiceBtn.isVisible().catch(() => false))) {
          await clickTracked(gcPage, confirmDiceBtn, confirmCounter, "confirm-gc-dice");
          await gcPage
            .waitForFunction(
              () => Number(globalThis.game.settings.get("spycraft2", "gcActionDice")?.value ?? 0) > 0,
              null,
              { timeout: 5000 }
            )
            .catch(() => {});
          diceConfirmed = await gcPage.evaluate(
            () => Number(globalThis.game.settings.get("spycraft2", "gcActionDice")?.value ?? 0) > 0
          );
        }
        const confirmEval = evaluateInteractionBudget(
          mergeDomIntoCounter(confirmCounter, await readDomAccounting(gcPage)),
          { maxActivations: 1, requireNoMandatoryScroll: true }
        );

        const cardBoosted =
          gcBoostResult.gcBoosts.length >= 1 &&
          gcBoostResult.boostTotal > 0 &&
          gcBoostResult.effectiveTotal > setup.origTotal;
        const spendOk = afterPool === setup.beforePool - 1 && cardBoosted && spendEval.pass;
        const nextOk = nextRes.ok && nextEval.pass;
        const confirmOk = diceConfirmed && confirmEval.pass;
        const ok = spendOk && nextOk && confirmOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `GC die/Next/confirm failed (spendOk=${spendOk} [pool=${afterPool}/${setup.beforePool - 1}, boosted=${cardBoosted}, ${spendEval.measured.activations}/1], nextOk=${nextOk} [${nextEval.measured.activations}/1], confirmOk=${confirmOk} [confirmed=${diceConfirmed}, ${confirmEval.measured.activations}/1]).`,
          evidence: {
            beforePool: setup.beforePool,
            origTotal: setup.origTotal,
            ...gcBoostResult,
            spendEval,
            nextRes,
            nextEval,
            diceConfirmed,
            confirmEval
          }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        if (origPool !== null) {
          await gcPage
            .evaluate(p => globalThis.game.settings.set("spycraft2", "gcActionDice", p), origPool)
            .catch(() => {});
        }
        if (origTurn !== null) {
          await gcPage
            .evaluate(({ cid, turn }) => globalThis.game.combats.get(cid)?.update?.({ turn }), {
              cid: fixtures.combatId,
              turn: origTurn
            })
            .catch(() => {});
        }
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        if (atkMsgId)
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), atkMsgId).catch(() => {});
      }
    }
  );

  // 4. GC: Party check request (first <= 3, repeated <= 2) + Player1 reply (<= 2), via real GC Console button
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-party-check-request-and-reply",
      title: "GC Party check request (first <= 3, repeated <= 2) and Player1 reply (<= 2) via real Console button"
    },
    async () => {
      const createdIds = [];
      let origCombatState = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await closeOpenWindows(player1Page);
        // Pause active fight state so GC Console shows the full top bar with direct requestCheck button
        origCombatState = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const prev = combat ? { round: combat.round, turn: combat.turn } : null;
          if (combat) await combat.update({ round: 0, turn: null });
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          return prev;
        }, fixtures);
        await gcPage.waitForTimeout(450);

        const reqBtn = gcPage.locator('.gc-console button[data-action="requestCheck"]:visible').first();
        if ((await reqBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: visible [data-action='requestCheck'] button missing in GC Console."
          };
        }

        const collectPartyReqs = prev =>
          gcPage.evaluate(
            ({ p, fx }) => {
              const s = new Set(p);
              const expectedUuids = [fx.p1SampleId, fx.p2SampleId, fx.layoutStressAgentId]
                .map(id => globalThis.game.actors.get(id)?.uuid)
                .filter(Boolean);
              const p1Uuid = globalThis.game.actors.get(fx.p1SampleId)?.uuid ?? null;
              return [...globalThis.game.messages.values()]
                .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest)
                .map(m => {
                  const req = m.flags?.spycraft2?.checkRequest ?? {};
                  const uuids = Array.isArray(req.actorUuids) ? req.actorUuids : [];
                  const exactParty =
                    expectedUuids.length === 3 &&
                    uuids.length === 3 &&
                    new Set(uuids).size === 3 &&
                    expectedUuids.every(u => uuids.includes(u));
                  const requestId = typeof req.id === "string" && req.id.trim() ? req.id : null;
                  return { id: m.id, requestId, p1Uuid, actorUuids: uuids, expectedUuids, exactParty };
                });
            },
            { p: prev, fx: fixtures }
          );
        const waitForReq = prev =>
          gcPage
            .waitForFunction(
              p => {
                const s = new Set(p);
                return [...globalThis.game.messages.values()].some(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest
                );
              },
              prev,
              { timeout: 6000 }
            )
            .catch(() => {});

        // Part A: First Party check request (<= 3)
        const before1 = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const gcCounter1 = createInteractionCounter("GC1-party-req-first");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, reqBtn, gcCounter1, "open-request-check");
        const dlg1 = gcPage.locator("dialog[open]:not(.closing)").last();
        await dlg1.waitFor({ state: "visible", timeout: 5000 });
        const partyPresetSel = dlg1.locator('select[name="preset"]').first();
        if ((await partyPresetSel.count()) > 0 && (await partyPresetSel.inputValue()) !== "party") {
          await selectTracked(gcPage, partyPresetSel, "party", gcCounter1, "select-preset-party");
        }
        await clickTracked(gcPage, dlg1.locator(DIALOG_OK_SEL).last(), gcCounter1, "submit-party-request");
        await waitForReq(before1);
        const gcEval1 = evaluateInteractionBudget(mergeDomIntoCounter(gcCounter1, await readDomAccounting(gcPage)), {
          maxActivations: 3,
          requireNoMandatoryScroll: true
        });
        const reqMsgs1Info = await collectPartyReqs(before1);
        const reqMsgs1 = reqMsgs1Info.map(r => r.id);
        createdIds.push(...reqMsgs1);
        if (reqMsgs1.length !== 1 || !reqMsgs1Info[0].exactParty || !reqMsgs1Info[0].requestId) {
          return {
            status: "fail",
            reason: `Expected 1 Party request matching full 3-agent team with non-empty id, got ${JSON.stringify(reqMsgs1Info)}.`
          };
        }

        // Player1 reply (<= 2)
        const p1Reply = await verifyCheckReply(player1Page, {
          reqMsgId: reqMsgs1[0],
          reqId: reqMsgs1Info[0].requestId,
          p1Uuid: reqMsgs1Info[0].p1Uuid,
          counterName: "Player1-party-reply",
          labelPrefix: "player-reply"
        });
        if (p1Reply.missing) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 reply button missing on Party request card."
          };
        }
        const { p1Eval, replies } = p1Reply;
        createdIds.push(...replies);

        // Part B: Repeated Party check request (<= 2 activations from remembered defaults)
        const before2 = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const gcCounter2 = createInteractionCounter("GC1-party-req-repeat");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, reqBtn, gcCounter2, "open-repeat-request");
        const dlg2 = gcPage.locator("dialog[open]:not(.closing)").last();
        await dlg2.waitFor({ state: "visible", timeout: 5000 });
        await clickTracked(gcPage, dlg2.locator(DIALOG_OK_SEL).last(), gcCounter2, "submit-repeat-request");
        await waitForReq(before2);
        const gcEval2 = evaluateInteractionBudget(mergeDomIntoCounter(gcCounter2, await readDomAccounting(gcPage)), {
          maxActivations: 2,
          requireNoMandatoryScroll: true
        });
        const reqMsgs2Info = await collectPartyReqs(before2);
        const reqMsgs2 = reqMsgs2Info.map(r => r.id);
        createdIds.push(...reqMsgs2);

        const repeatValid =
          reqMsgs2.length === 1 && Boolean(reqMsgs2Info[0].exactParty) && Boolean(reqMsgs2Info[0].requestId);
        const ok =
          reqMsgs1.length === 1 &&
          replies.length === 1 &&
          p1Reply.p1Rolled &&
          repeatValid &&
          gcEval1.pass &&
          p1Eval.pass &&
          gcEval2.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Party request failed (req1=${reqMsgs1.length} [${gcEval1.measured.activations}/3], reply=${replies.length} p1Rolled=${p1Reply.p1Rolled} [${p1Eval.measured.activations}/2], repeatValid=${repeatValid} [${gcEval2.measured.activations}/2]).`,
          evidence: { reqMsgs1Info, replies, p1Rolled: p1Reply.p1Rolled, reqMsgs2Info, gcEval1, p1Eval, gcEval2 }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origCombatState) {
          await gcPage
            .evaluate(
              async ({ fx, st }) => {
                await globalThis.game.combats.get(fx.combatId)?.update?.(st);
              },
              { fx: fixtures, st: origCombatState }
            )
            .catch(() => {});
        }
        await deleteMessages(gcPage, createdIds);
      }
    }
  );

  // 5. GC: Selected check request (<= 3) + Player1 reply (<= 2) via real Console button & real Playwright selectOption
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-selected-check-request",
      title: "GC Selected check request (<= 3) and Player1 reply (<= 2) via real Console button and real select input"
    },
    async () => {
      const createdIds = [];
      let origCombatState = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await closeOpenWindows(player1Page);
        origCombatState = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const prev = combat ? { round: combat.round, turn: combat.turn } : null;
          if (combat) await combat.update({ round: 0, turn: null });
          const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.document.actorId === fx.p1SampleId);
          tok?.control?.({ releaseOthers: true });
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          return prev;
        }, fixtures);
        await gcPage.waitForTimeout(450);

        const reqBtn = gcPage.locator('.gc-console button[data-action="requestCheck"]:visible').first();
        if ((await reqBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: visible [data-action='requestCheck'] button missing."
          };
        }
        const beforeReq = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const gcCounter = createInteractionCounter("GC1-selected-req");
        await startDomAccounting(gcPage);

        // 1. Open request dialog
        await clickTracked(gcPage, reqBtn, gcCounter, "open-selected-request");
        const dlg = gcPage.locator("dialog[open]:not(.closing)").last();
        await dlg.waitFor({ state: "visible", timeout: 5000 });

        // 2. Choose "Selected" preset via real scroll-tracked keyboard input (counted!)
        const audSel = dlg.locator('select[name="preset"]').first();
        if ((await audSel.count()) === 0) {
          await readDomAccounting(gcPage);
          return {
            status: "fail",
            reason: 'Precondition not observed: select[name="preset"] missing in Selected check request dialog.'
          };
        }
        await selectTracked(gcPage, audSel, "selected", gcCounter, "select-preset-selected");

        // 3. Submit request
        const submitBtn = dlg.locator(DIALOG_OK_SEL).last();
        await clickTracked(gcPage, submitBtn, gcCounter, "submit-selected-request");
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest);
            },
            beforeReq,
            { timeout: 6000 }
          )
          .catch(() => {});
        const gcEval = evaluateInteractionBudget(mergeDomIntoCounter(gcCounter, await readDomAccounting(gcPage)), {
          maxActivations: 3,
          requireNoMandatoryScroll: true
        });
        const reqMsgsInfo = await gcPage.evaluate(
          ({ prev, fx }) => {
            const s = new Set(prev);
            const p1Uuid = globalThis.game.actors.get(fx.p1SampleId)?.uuid ?? null;
            return [...globalThis.game.messages.values()]
              .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest)
              .map(m => {
                const req = m.flags?.spycraft2?.checkRequest ?? {};
                const uuids = req.actorUuids ?? [];
                return {
                  id: m.id,
                  requestId: req.id ?? null,
                  p1Uuid,
                  actorUuids: uuids,
                  onlySelectedP1: Boolean(p1Uuid && uuids.length === 1 && uuids[0] === p1Uuid)
                };
              });
          },
          { prev: beforeReq, fx: fixtures }
        );
        const reqMsgs = reqMsgsInfo.map(r => r.id);
        createdIds.push(...reqMsgs);
        if (reqMsgs.length !== 1 || !reqMsgsInfo[0].onlySelectedP1 || !reqMsgsInfo[0].requestId) {
          return {
            status: "fail",
            reason: `Expected 1 Selected check request targeting only Player1, got ${JSON.stringify(reqMsgsInfo)}.`
          };
        }

        // Player1 reply (<= 2)
        const p1Reply = await verifyCheckReply(player1Page, {
          reqMsgId: reqMsgs[0],
          reqId: reqMsgsInfo[0].requestId,
          p1Uuid: reqMsgsInfo[0].p1Uuid,
          counterName: "Player1-selected-reply",
          labelPrefix: "player-selected-reply"
        });
        if (p1Reply.missing) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 reply button missing on Selected request card."
          };
        }
        const { p1Eval, replies } = p1Reply;
        createdIds.push(...replies);

        const ok = reqMsgs.length === 1 && replies.length === 1 && p1Reply.p1Rolled && gcEval.pass && p1Eval.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Selected check request failed (req=${reqMsgs.length} [${gcEval.measured.activations}/3], reply=${replies.length} p1Rolled=${p1Reply.p1Rolled} [${p1Eval.measured.activations}/2]).`,
          evidence: { reqMsgs, replies, p1Rolled: p1Reply.p1Rolled, gcEval, p1Eval }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origCombatState) {
          await gcPage
            .evaluate(
              async ({ fx, st }) => {
                await globalThis.game.combats.get(fx.combatId)?.update?.(st);
              },
              { fx: fixtures, st: origCombatState }
            )
            .catch(() => {});
        }
        await deleteMessages(gcPage, createdIds);
      }
    }
  );

  // 6. GC Console: clock advance (<= 1), Dramatic Conflict next stage (<= 1), and reaching Wrap-up work (<= 1)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-console-clock-advance",
      title: "GC Console clock advance (<= 1), Dramatic Conflict next stage (<= 1), and Wrap-up reach (<= 1)"
    },
    async () => {
      let origTime = null;
      let origMission = null;
      let origConflicts = null;
      let savedCombat = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        const setup = await gcPage.evaluate(async () => {
          const g = globalThis.game;
          const prevTime = Number(g.time?.worldTime ?? 0);
          const prevMission = structuredClone(g.settings.get("spycraft2", "mission"));
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          return { prevTime, prevMission };
        });
        origTime = setup.prevTime;
        origMission = setup.prevMission;
        await gcPage.waitForTimeout(450);

        // Part A: Clock advance (<= 1)
        const clockBtn = gcPage.locator('.gc-console button[data-action="shellClockStep"]:visible').first();
        if ((await clockBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: visible shellClockStep button missing in GC Console."
          };
        }
        const clockCounter = createInteractionCounter("GC1-clock");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, clockBtn, clockCounter, "clock-step");
        await gcPage
          .waitForFunction(prev => Number(globalThis.game.time?.worldTime ?? prev) > prev, origTime, { timeout: 5000 })
          .catch(() => {});
        const clockEval = evaluateInteractionBudget(
          mergeDomIntoCounter(clockCounter, await readDomAccounting(gcPage)),
          { maxActivations: 1, requireNoMandatoryScroll: true }
        );
        const afterTime = await gcPage.evaluate(() => Number(globalThis.game.time?.worldTime ?? 0));

        // Part B: Dramatic Conflict next stage (<= 1, 0 dialogs, 0 scroll) — between-fights Play view (#908)
        const conflictSnapOrig = await gcPage.evaluate(fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const combatObj = combat ? combat.toObject() : null;
          if (combatObj) delete combatObj._id;
          return {
            prev: structuredClone(g.settings.get("spycraft2", "conflicts") ?? {}),
            combatObj
          };
        }, fixtures);
        origConflicts = conflictSnapOrig.prev;
        savedCombat = conflictSnapOrig.combatObj;
        const conflictBefore = await gcPage.evaluate(async fx => {
          const { startConflict } = await import("/systems/spycraft2/module/rules/gc/conflict.mjs");
          const { saveConflict } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          if (combat) await combat.delete();
          const created = {
            ...startConflict("chase", {
              name: "Gate 4 Chase",
              predator: { name: "Agent", bonus: 5 },
              prey: { name: "Courier", bonus: 4 }
            }),
            step: "outside"
          };
          await saveConflict("g4-chase", created);
          return { id: "g4-chase", round: Number(created.round ?? 1) };
        }, fixtures);
        const playTab = gcPage.locator('.gc-console button[data-action="shellView"][data-view="play"]:visible').first();
        if ((await playTab.count()) > 0) {
          await playTab.click({ timeout: 4000 }).catch(() => {});
          await gcPage.waitForTimeout(450);
        }
        // Reset scroll to top on all Console ancestors before measuring Part B (#908 must render Conflicts open & above fold)
        await resetScroll(gcPage, ".gc-console, .gc-console .window-content, .gc-console .gc-console-body");
        const advBtn = gcPage.locator('.gc-console button[data-action="advanceConflict"]:visible').first();
        const conflictCounter = createInteractionCounter("GC1-conflict-stage");
        await startDomAccounting(gcPage);
        let conflictClicked = false;
        if ((await advBtn.count()) > 0) {
          await clickTracked(gcPage, advBtn, conflictCounter, "advance-conflict");
          conflictClicked = true;
          await gcPage
            .waitForFunction(
              ({ id, prevRound }) =>
                Number(globalThis.game.settings.get("spycraft2", "conflicts")?.[id]?.round ?? prevRound) > prevRound,
              { id: conflictBefore.id, prevRound: conflictBefore.round },
              { timeout: 5000 }
            )
            .catch(() => {});
        }
        const conflictSnap = mergeDomIntoCounter(conflictCounter, await readDomAccounting(gcPage));
        const conflictEval = evaluateInteractionBudget(conflictSnap, {
          maxActivations: 1,
          requireNoMandatoryScroll: true
        });
        const conflictRoundAfter = await gcPage.evaluate(
          id => Number(globalThis.game.settings.get("spycraft2", "conflicts")?.[id]?.round ?? 0),
          conflictBefore.id
        );

        // Part C: Reaching Wrap-up work (<= 1) via real GC Console Wrap-up button / tab (reset ALL scrollable ancestors)
        await resetScroll(gcPage, ".gc-console, .gc-console .window-content, .gc-console .gc-console-body");
        const wrapBefore = await gcPage.evaluate(() =>
          Boolean(
            document.querySelector(
              ".gc-console .gc-view[data-view='wrapup'], .gc-console .gc-wrapup, .gc-console [data-action='setScenesOverride']"
            )
          )
        );
        const wrapBtn = gcPage
          .locator(
            '.gc-console button[data-action="goToWrapup"]:visible, .gc-console button[data-action="shellView"][data-view="wrapup"]:visible'
          )
          .first();
        const wrapCounter = createInteractionCounter("GC1-wrapup");
        await startDomAccounting(gcPage);
        let wrapClicked = false;
        if ((await wrapBtn.count()) > 0) {
          await clickTracked(gcPage, wrapBtn, wrapCounter, "go-to-wrapup");
          wrapClicked = true;
          await gcPage
            .waitForFunction(
              () =>
                Boolean(
                  document.querySelector(
                    ".gc-console .gc-view[data-view='wrapup'], .gc-console .gc-wrapup, .gc-console [data-action='setScenesOverride']"
                  )
                ),
              null,
              { timeout: 5000 }
            )
            .catch(() => {});
        }
        const wrapEval = evaluateInteractionBudget(mergeDomIntoCounter(wrapCounter, await readDomAccounting(gcPage)), {
          maxActivations: 1,
          requireNoMandatoryScroll: true
        });
        const wrapReached = await gcPage.evaluate(() =>
          Boolean(
            document.querySelector(
              ".gc-console .gc-view[data-view='wrapup'], .gc-console .gc-wrapup, .gc-console [data-action='setScenesOverride']"
            )
          )
        );

        const clockOk = afterTime > origTime && clockEval.pass;
        const conflictOk =
          Boolean(conflictBefore) &&
          conflictClicked &&
          conflictRoundAfter === conflictBefore.round + 1 &&
          conflictSnap.dialogTransitions === 0 &&
          conflictEval.pass;
        const wrapOk = !wrapBefore && wrapClicked && wrapReached && wrapEval.pass;
        const ok = clockOk && conflictOk && wrapOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `GC Console progression failed (clockOk=${clockOk} [${clockEval.measured.activations}/1], conflictOk=${conflictOk} [clicked=${conflictClicked}, round=${conflictBefore.round}->${conflictRoundAfter}, dlg=${conflictSnap.dialogTransitions}, ${conflictEval.measured.activations}/1], wrapOk=${wrapOk} [before=${wrapBefore}, clicked=${wrapClicked}, reached=${wrapReached}, ${wrapEval.measured.activations}/1]).`,
          evidence: {
            origTime,
            afterTime,
            clockEval,
            conflictBefore,
            conflictRoundAfter,
            conflictClicked,
            conflictEval,
            wrapBefore,
            wrapClicked,
            wrapReached,
            wrapEval
          }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        if (origConflicts !== null) {
          await gcPage
            .evaluate(c => globalThis.game.settings.set("spycraft2", "conflicts", c), origConflicts)
            .catch(() => {});
        }
        if (savedCombat) {
          const restoredCombatId = await restoreCombatIfDeleted(gcPage, savedCombat, fixtures.combatId);
          if (restoredCombatId) fixtures.combatId = restoredCombatId;
        }
        await gcPage
          .evaluate(
            async ({ t, m }) => {
              const g = globalThis.game;
              if (t !== null) {
                const delta = t - Number(g.time?.worldTime ?? 0);
                if (delta !== 0) await g.time.advance(delta);
              }
              if (m) await g.settings.set("spycraft2", "mission", m);
            },
            { t: origTime, m: origMission }
          )
          .catch(() => {});
      }
    }
  );

  // 7. GC: Story-scene transition — ordinary (<= 1, linked map), alternative review (<= 2), and unlinked control
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-story-scene-transition",
      title: "GC ordinary (<= 1, linked map) and alternative review (<= 2) story-scene transitions fit budgets"
    },
    async () => {
      let origState = null;
      let switchedScene = false;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        origState = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const origMission = structuredClone(g.settings.get("spycraft2", "mission") ?? {});
          const origSceneState = structuredClone(getSceneState());
          const origActiveId = g.scenes.active?.id ?? fx.scenes.tactical;
          const combat = g.combats.get(fx.combatId);
          const savedCombat = combat ? combat.toObject() : null;
          if (savedCombat) delete savedCombat._id;
          return { origMission, origSceneState, origActiveId, savedCombat };
        }, fixtures);
        switchedScene = true;
        await gcPage.evaluate(
          async ({ fx, origMission, origSceneState }) => {
            const g = globalThis.game;
            const { setSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
            const combat = g.combats.get(fx.combatId);
            if (combat) await combat.delete();

            const mission = structuredClone(origMission);
            mission.status = "active";
            mission.storyScenes = {
              scene1: {
                id: "scene1",
                kind: "scene",
                number: 1,
                title: "Harbor Approach",
                maps: [fx.scenes.tactical],
                played: { order: 1, counted: true }
              },
              scene2: {
                id: "scene2",
                kind: "scene",
                number: 2,
                title: "Dockside Warehouse",
                maps: [fx.scenes.gridless],
                played: null
              },
              scene3: {
                id: "scene3",
                kind: "scene",
                number: 3,
                title: "Roof Extraction",
                maps: [fx.scenes.tactical],
                played: null
              },
              scene4: {
                id: "scene4",
                kind: "scene",
                number: 4,
                title: "Safe House Debrief",
                maps: [],
                played: null
              }
            };
            await g.settings.set("spycraft2", "mission", mission);
            await setSceneState({ ...(origSceneState ?? {}), storySceneId: "scene1" });
            const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
            const pop = await openGCConsole({ window: true });
            pop?.setPosition?.({ top: 40, height: "auto" });
          },
          { fx: fixtures, origMission: origState.origMission, origSceneState: origState.origSceneState }
        );
        await gcPage.waitForTimeout(550);

        const storyPlayTab = gcPage
          .locator('.gc-console button[data-action="shellView"][data-view="play"]:visible')
          .first();
        if ((await storyPlayTab.count()) > 0) {
          await storyPlayTab.click({ timeout: 4000 }).catch(() => {});
          await gcPage.waitForTimeout(350);
        }
        await resetScroll(gcPage);
        const nextBtn = gcPage.locator('.gc-console button[data-action="nextStoryScene"]:visible').first();
        if ((await nextBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: visible nextStoryScene button missing in GC Console."
          };
        }
        // Part A: Ordinary transition (scene1 -> scene2, 1 linked map): <= 1 activation, 0 dialogs
        const ordCounter = createInteractionCounter("GC1-scene-ordinary");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, nextBtn, ordCounter, "ordinary-next-story-scene");
        for (let i = 0; i < 120; i++) {
          const ready = await gcPage.evaluate(async gridlessId => {
            const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
            const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
            return (
              storySceneInPlay(globalThis.game.settings.get("spycraft2", "mission"), getSceneState()) === "scene2" &&
              Boolean(globalThis.game.scenes.get(gridlessId)?.active) &&
              Boolean(globalThis.canvas?.ready)
            );
          }, fixtures.scenes.gridless);
          if (ready) break;
          await gcPage.waitForTimeout(250);
        }
        const ordSnap = mergeDomIntoCounter(ordCounter, await readDomAccounting(gcPage));
        const ordEval = evaluateInteractionBudget(ordSnap, { maxActivations: 1, requireNoMandatoryScroll: true });
        const ordState = await gcPage.evaluate(async fx => {
          const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
          const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          return {
            inPlay: storySceneInPlay(globalThis.game.settings.get("spycraft2", "mission"), getSceneState()),
            mapActive: Boolean(globalThis.game.scenes.get(fx.scenes.gridless)?.active)
          };
        }, fixtures);

        // Part B: Alternative review transition (scene2 -> scene3 via Choose… review dialog): <= 2 activations
        await gcPage.waitForTimeout(500);
        const altBtn = gcPage.locator('.gc-console button[data-action="chooseNextStoryScene"]:visible').first();
        const altCounter = createInteractionCounter("GC1-scene-alternative");
        await startDomAccounting(gcPage);
        let altPreview = { hasMapSelect: false, hasClockControl: false, changesCount: 0 };
        if ((await altBtn.count()) > 0) {
          await clickTracked(gcPage, altBtn, altCounter, "alternative-next-story-scene");
          const confirmBtn = gcPage.locator('dialog[open]:not(.closing) button[data-action="ok"]').last();
          await confirmBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
          altPreview = await gcPage.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
            if (!dlg) return { hasMapSelect: false, hasClockControl: false, changesCount: 0 };
            return {
              hasMapSelect: Boolean(dlg.querySelector('.gc-next-map select[name="activateMap"]')),
              hasClockControl: Boolean(dlg.querySelector('.gc-next-clock input[name="clock"]')),
              changesCount: dlg.querySelectorAll(".gc-next-changes li").length
            };
          });
          if ((await confirmBtn.count()) > 0) {
            await clickTracked(gcPage, confirmBtn, altCounter, "alternative-confirm-story-scene");
          }
          for (let i = 0; i < 120; i++) {
            const ready = await gcPage.evaluate(async tacticalId => {
              const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
              const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
              return (
                storySceneInPlay(globalThis.game.settings.get("spycraft2", "mission"), getSceneState()) === "scene3" &&
                Boolean(globalThis.game.scenes.get(tacticalId)?.active) &&
                Boolean(globalThis.canvas?.ready)
              );
            }, fixtures.scenes.tactical);
            if (ready) break;
            await gcPage.waitForTimeout(250);
          }
        }
        const altSnap = mergeDomIntoCounter(altCounter, await readDomAccounting(gcPage));
        const altEval = evaluateInteractionBudget(altSnap, { maxActivations: 2, requireNoMandatoryScroll: true });
        const altState = { inPlay: await getStorySceneInPlay(gcPage) };

        // Part C (uncounted control): genuinely unlinked scene4 (maps: []) opens review dialog,
        // hits the mapChosen guard on bare submit, and transitions cleanly after selecting "stay".
        await gcPage.waitForTimeout(500);
        const unlinkedHandoffClear = await gcPage.evaluate(async () => {
          const { sceneHandoff } =
            await import("/systems/spycraft2/module/apps/gc/missions/console/play/play-view.mjs");
          const mission = globalThis.game.settings.get("spycraft2", "mission");
          return sceneHandoff(mission?.storyScenes?.scene4, [...(globalThis.game.scenes ?? [])]).clear;
        });
        await resetScroll(gcPage);
        const unlinkedCounter = createInteractionCounter("GC1-scene-unlinked-control");
        let unlinkedOpened = false;
        let unlinkedInitialValue = null;
        let unlinkedGuardAlert = "";
        let unlinkedValueMissing = false;
        let unlinkedDialogStayedOpen = false;
        let unlinkedBlockedStayedOnScene3 = false;
        let unlinkedFinalInPlay = null;
        const nextBtnUnlinked = gcPage.locator('.gc-console button[data-action="nextStoryScene"]:visible').first();
        if ((await nextBtnUnlinked.count()) > 0) {
          await clickTracked(gcPage, nextBtnUnlinked, unlinkedCounter, "unlinked-open-next-story-scene");
          const mapSel = gcPage.locator('dialog[open]:not(.closing) select[name="activateMap"]').last();
          await mapSel.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
          if ((await mapSel.count()) > 0) {
            unlinkedOpened = true;
            unlinkedInitialValue = await mapSel.inputValue();
            // Bare submit without picking a map must be blocked (HTML5 required valueMissing or mapChosen guard)
            // and keep scene3 in play.
            const ok1 = gcPage.locator('dialog[open]:not(.closing) button[data-action="ok"]').last();
            await clickTracked(gcPage, ok1, unlinkedCounter, "unlinked-submit-without-map");
            await gcPage.waitForTimeout(400);
            const guardState = await gcPage.evaluate(() => {
              const dlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
              if (!dlg) return { open: false, alert: "", valueMissing: false };
              const sel = dlg.querySelector('select[name="activateMap"]');
              const alert = dlg.querySelector('p.gc-note.bad[role="alert"]');
              return {
                open: true,
                alert: String(alert?.textContent ?? "").trim(),
                valueMissing: Boolean(sel?.validity?.valueMissing)
              };
            });
            unlinkedDialogStayedOpen = guardState.open;
            unlinkedGuardAlert = guardState.alert;
            unlinkedValueMissing = guardState.valueMissing;
            unlinkedBlockedStayedOnScene3 = (await getStorySceneInPlay(gcPage)) === "scene3";
            // Now select "stay" via selectTracked and submit to transition to scene4.
            const mapSelRetry = gcPage.locator('dialog[open]:not(.closing) select[name="activateMap"]').last();
            if ((await mapSelRetry.count()) > 0) {
              await selectTracked(gcPage, mapSelRetry, "stay", unlinkedCounter, "unlinked-select-stay");
              const ok2 = gcPage.locator('dialog[open]:not(.closing) button[data-action="ok"]').last();
              await clickTracked(gcPage, ok2, unlinkedCounter, "unlinked-confirm-stay");
              for (let i = 0; i < 100; i++) {
                const inPlay = await getStorySceneInPlay(gcPage);
                if (inPlay === "scene4") {
                  unlinkedFinalInPlay = inPlay;
                  break;
                }
                await gcPage.waitForTimeout(200);
              }
            }
          }
        }
        const unlinkedGuardBlocked =
          unlinkedDialogStayedOpen &&
          (/Choose a map or keep the current map\./i.test(unlinkedGuardAlert) ||
            (unlinkedValueMissing && /Review where players will go/i.test(unlinkedGuardAlert)));
        const unlinkedOk =
          unlinkedHandoffClear === false &&
          unlinkedOpened &&
          unlinkedInitialValue === "" &&
          unlinkedGuardBlocked &&
          unlinkedBlockedStayedOnScene3 &&
          unlinkedFinalInPlay === "scene4";

        const ordOk =
          ordState.inPlay === "scene2" && ordState.mapActive && ordSnap.dialogTransitions === 0 && ordEval.pass;
        const altPreviewOk = altPreview.hasMapSelect && altPreview.hasClockControl && altPreview.changesCount >= 1;
        const altOk = altState.inPlay === "scene3" && altSnap.dialogTransitions >= 1 && altPreviewOk && altEval.pass;
        const ok = ordOk && altOk && unlinkedOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Story-scene transition failed (ordOk=${ordOk} [${ordEval.measured.activations}/1], altOk=${altOk} [${altEval.measured.activations}/2], altPreviewOk=${altPreviewOk}, unlinkedOk=${unlinkedOk}).`,
          evidence: {
            ordState,
            ordEval,
            altState,
            altPreview,
            altEval,
            unlinked: {
              handoffClear: unlinkedHandoffClear,
              opened: unlinkedOpened,
              initialValue: unlinkedInitialValue,
              dialogStayedOpen: unlinkedDialogStayedOpen,
              valueMissing: unlinkedValueMissing,
              guardAlert: unlinkedGuardAlert,
              blockedStayedOnScene3: unlinkedBlockedStayedOnScene3,
              finalInPlay: unlinkedFinalInPlay
            }
          }
        };
      } finally {
        if (switchedScene && origState) {
          await gcPage
            .evaluate(
              async ({ fx, st }) => {
                const g = globalThis.game;
                const { setSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
                await g.settings.set("spycraft2", "mission", st.origMission);
                if (st.origSceneState) await setSceneState(st.origSceneState);
                await g.scenes.get(st.origActiveId)?.activate?.();
                await g.scenes.get(fx.scenes.tactical)?.view?.();
              },
              { fx: fixtures, st: origState }
            )
            .catch(() => {});
          const restoredCombatId = await restoreCombatIfDeleted(gcPage, origState.savedCombat, fixtures.combatId);
          if (restoredCombatId) fixtures.combatId = restoredCombatId;
          await gcPage
            .waitForFunction(
              id => Boolean(globalThis.game.scenes.get(id)?.active && globalThis.canvas?.ready),
              fixtures.scenes.tactical,
              { timeout: 10000 }
            )
            .catch(() => {});
          await player1Page
            .waitForFunction(
              id => Boolean(globalThis.game.scenes.get(id)?.active && globalThis.canvas?.ready),
              fixtures.scenes.tactical,
              { timeout: 10000 }
            )
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
      }
    }
  );

  // 8. GC: 6-target Blast post-damage settlement (<= 3 activations; ALL 6 targets settled once with exact damage!)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-6target-blast",
      title: "GC 6-target Blast post-damage settlement settles all 6 targets once within <= 3 activations"
    },
    async () => {
      let tempWeaponId = null;
      let createdTokIds = [];
      let dmgMsgId = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const setup = await gcPage.evaluate(async fx => {
          const { rollAgentWeaponDamage } = await import("/systems/spycraft2/module/apps/damage-application.mjs");
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const attacker = g.actors.get(fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name", "system.damage"] });
          const entry = [...idx].find(
            e => /rocket|fragmentation/i.test(e.name) && String(e.system?.damage ?? "").includes("d")
          );
          if (!entry || !attacker) return { ok: false, reason: "Missing Blast weapon or attacker." };
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);

          // Place 6 Special NPC tokens around Ground Zero (400, 400) so all 6 are clearly caught in ring 0/1
          const baseTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
          const coords = [
            { x: 400, y: 400 },
            { x: 500, y: 400 },
            { x: 300, y: 400 },
            { x: 400, y: 500 },
            { x: 400, y: 300 },
            { x: 500, y: 500 }
          ];
          const toCreate = coords.map((pos, i) => ({
            ...baseTok.toObject(),
            _id: undefined,
            name: `Blast Target ${i + 1}`,
            x: pos.x,
            y: pos.y,
            elevation: 0,
            actorLink: false
          }));
          const created = await scene.createEmbeddedDocuments("Token", toCreate);
          const before = new Set([...g.messages.keys()]);
          void rollAgentWeaponDamage(attacker, w, { dialog: false, skipDialog: true });
          let msg = null;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            const btn = document.querySelector(
              'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
            );
            if (btn) btn.click();
            msg = [...g.messages.values()]
              .reverse()
              .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (msg) break;
          }
          return {
            ok: Boolean(msg),
            weaponId: w.id,
            dmgMsgId: msg?.id ?? null,
            tokIds: created.map(t => t.id),
            tokUuids: created.map(t => t.uuid),
            vitBefore: Object.fromEntries(created.map(t => [t.uuid, Number(t.actor?.system?.vitality?.value ?? 0)])),
            wndBefore: Object.fromEntries(created.map(t => [t.uuid, Number(t.actor?.system?.wounds?.value ?? 0)])),
            trackBefore: Object.fromEntries(
              created.map(t => [t.uuid, JSON.stringify(t.actor?.system?.damageTrack ?? null)])
            )
          };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        createdTokIds = setup.tokIds ?? [];
        dmgMsgId = setup.dmgMsgId ?? null;
        if (!setup.ok || !dmgMsgId)
          return { status: "fail", reason: setup.reason ?? "Blast damage card did not post." };

        // Per #834: measure placement/deviation separately before the post-placement settlement boundary (<= 3).
        const placeCounter = createInteractionCounter("GC1-6target-blast-placement");
        await startDomAccounting(gcPage);

        // Placement & deviation: Place Ground Zero -> Check attack
        const gzBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button.sc2-primary-action`)
          .filter({ hasText: /Place Ground Zero/i })
          .first();
        if ((await gzBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Place Ground Zero button missing." };
        }
        await clickTracked(gcPage, gzBtn, placeCounter, "blast-place-gz");
        const dlg1 = gcPage.locator("dialog[open]:not(.closing)").last();
        await dlg1.waitFor({ state: "visible", timeout: 5000 });
        await gcPage.evaluate(tUuid => {
          const dlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
          const sel = dlg?.querySelector('select[name="source"]');
          if (sel) {
            const opt = [...sel.options].find(o => o.value === tUuid || o.textContent?.includes("Blast Target 1"));
            if (opt) {
              sel.value = opt.value;
              sel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
          const atk = dlg?.querySelector('input[name="attack"]');
          if (atk) {
            atk.value = "25";
            atk.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }, setup.tokUuids[0]);
        const checkBtn = dlg1
          .locator("footer button")
          .filter({ hasText: /Check attack/i })
          .first();
        await clickTracked(gcPage, checkBtn, placeCounter, "blast-check-attack");
        const placeSnap = mergeDomIntoCounter(placeCounter, await readDomAccounting(gcPage));

        // Post-placement settlement (<= 3 GC actions): Review exposure -> Resolve ready targets
        const counter = createInteractionCounter("GC1-6target-blast");
        await startDomAccounting(gcPage);
        const revBtn = gcPage
          .locator("dialog[open]:not(.closing) footer button")
          .filter({ hasText: /Review exposure/i })
          .first();
        await revBtn.waitFor({ state: "visible", timeout: 5000 });
        await clickTracked(gcPage, revBtn, counter, "blast-review-exposure");

        const resolveBtn = gcPage
          .locator("dialog[open]:not(.closing) footer button")
          .filter({ hasText: /Resolve ready targets|Confirm/i })
          .first();
        await resolveBtn.waitFor({ state: "visible", timeout: 5000 });
        await clickTracked(gcPage, resolveBtn, counter, "blast-resolve-all");
        // Wait for the Blast settlement dialog to close and all 6 tokens to reflect damage (read-only poll, never calls openBlast).
        await gcPage
          .waitForFunction(() => document.querySelectorAll("dialog[open]:not(.closing)").length === 0, null, {
            timeout: 15000
          })
          .catch(() => {});
        await gcPage
          .waitForFunction(
            ({ fx, uuids, vitBefore, wndBefore, trackBefore }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              return uuids.every(u => {
                const tok = [...scene.tokens].find(t => t.uuid === u);
                const vit = Number(tok?.actor?.system?.vitality?.value ?? vitBefore[u]);
                const wnd = Number(tok?.actor?.system?.wounds?.value ?? wndBefore[u]);
                const dt = tok?.actor?.system?.damageTrack ?? null;
                const trackDamaged =
                  JSON.stringify(dt) !== trackBefore[u] &&
                  (Number(dt?.accumulated ?? 0) > 0 || (dt?.state && dt.state !== "active"));
                return vit < vitBefore[u] || wnd < wndBefore[u] || trackDamaged;
              });
            },
            {
              fx: fixtures,
              uuids: setup.tokUuids,
              vitBefore: setup.vitBefore,
              wndBefore: setup.wndBefore,
              trackBefore: setup.trackBefore
            },
            { timeout: 10000 }
          )
          .catch(() => {});
        await gcPage.waitForTimeout(500);

        const evalRes = evaluateInteractionBudget(mergeDomIntoCounter(counter, await readDomAccounting(gcPage)), {
          maxActivations: 3,
          requireNoMandatoryScroll: true
        });

        // Verify ALL 6 targets settled once in THIS Blast's journal and took damage!
        const blastResult = await gcPage.evaluate(
          async ({ fx, mId, uuids, vitBefore, wndBefore, trackBefore }) => {
            const { openBlast } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
            const g = globalThis.game;
            const msg = g.messages.get(mId);
            const session = msg?.flags?.spycraft2?.stagedBlast ? await openBlast(msg) : null;
            const entries = session ? ((await session.journal.readAll())?.entries ?? {}) : {};
            const frozenTargets = session?.data?.frozen?.targets ?? [];
            const ourTargets = frozenTargets.filter(t => uuids.includes(t.tokenUuid));
            const settledOur = ourTargets.filter(t => {
              const idx = frozenTargets.indexOf(t);
              return entries[`target-${idx}`]?.state === "complete";
            });
            const scene = g.scenes.get(fx.scenes.tactical);
            const damagedCount = uuids.filter(u => {
              const tok = [...scene.tokens].find(t => t.uuid === u);
              const vit = Number(tok?.actor?.system?.vitality?.value ?? vitBefore[u]);
              const wnd = Number(tok?.actor?.system?.wounds?.value ?? wndBefore[u]);
              const dt = tok?.actor?.system?.damageTrack ?? null;
              const trackDamaged =
                JSON.stringify(dt) !== trackBefore[u] &&
                (Number(dt?.accumulated ?? 0) > 0 || (dt?.state && dt.state !== "active"));
              return vit < vitBefore[u] || wnd < wndBefore[u] || trackDamaged;
            }).length;
            return {
              caughtCount: ourTargets.length,
              settledCount: settledOur.length,
              damagedCount
            };
          },
          {
            fx: fixtures,
            mId: dmgMsgId,
            uuids: setup.tokUuids,
            vitBefore: setup.vitBefore,
            wndBefore: setup.wndBefore,
            trackBefore: setup.trackBefore
          }
        );

        const ok =
          blastResult.caughtCount === 6 &&
          blastResult.settledCount === 6 &&
          blastResult.damagedCount === 6 &&
          evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `6-target Blast failed (caught=${blastResult.caughtCount}/6, settled=${blastResult.settledCount}/6, damaged=${blastResult.damagedCount}/6, ${evalRes.violations.join("; ")}).`,
          evidence: { blastResult, placementActivations: placeSnap.activations, ...evalRes }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId, tIds, mId }) => {
              const g = globalThis.game;
              if (tIds.length)
                await g.scenes
                  .get(fx.scenes.tactical)
                  ?.deleteEmbeddedDocuments("Token", tIds)
                  .catch(() => {});
              if (wId)
                await g.actors
                  .get(fx.npcs.special)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              if (mId)
                await g.messages
                  .get(mId)
                  ?.delete?.()
                  .catch(() => {});
            },
            { fx: fixtures, wId: tempWeaponId, tIds: createdTokIds, mId: dmgMsgId }
          )
          .catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
      }
    }
  );

  // 9. GC: 3-hit Burst post-resolution damage (<= 2 activations: Roll 3 -> Apply all; exact 3 cards, exact total damage, NO single-card fallback!)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-3hit-burst-damage",
      title: "GC 3-hit Burst post-resolution damage applies all 3 cards once within <= 2 activations"
    },
    async () => {
      let tempWeaponId = null;
      const createdIds = [];
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await setForcedD20(gcPage, 15);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          const attacker = g.actors.get(fx.p1SampleId);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry || !tgtTok || !atkTok)
            return { ok: false, reason: "Missing Steyr AUG, attacker, or Promoted NPC token." };
          await atkTok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.actor.update({ "system.defense.misc": -40 });
          await attacker.update({ "system.proficiencies.rifle": true, "system.proficiencies.heavy": true });
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const origVit = Number(tgtTok.actor.system?.vitality?.value ?? 16);
          const origWnd = Number(tgtTok.actor.system?.wounds?.value ?? 15);

          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(w, {
            askContext: true,
            token: atkTok.uuid,
            target: tgtTok.uuid,
            targetActorUuid: tgtTok.actor.uuid
          });
          let atkMsg = null;
          let submitted = false;
          for (let i = 0; i < 35; i++) {
            await new Promise(r => setTimeout(r, 150));
            if (!submitted) {
              const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
              if (dlg) {
                const unifiedSel = dlg.querySelector('select[data-sc2-unified-action="true"]');
                if (unifiedSel) {
                  unifiedSel.value = "fire:burst";
                  unifiedSel.dispatchEvent(new Event("change", { bubbles: true }));
                } else {
                  const fireSel = dlg.querySelector('select[name="fireAction"]');
                  if (fireSel) {
                    fireSel.value = "burst";
                    fireSel.dispatchEvent(new Event("change", { bubbles: true }));
                  }
                }
                const mod = dlg.querySelector('input[name="situationalModifier"]');
                if (mod) {
                  mod.value = "40";
                  mod.dispatchEvent(new Event("input", { bubbles: true }));
                  mod.dispatchEvent(new Event("change", { bubbles: true }));
                }
                const btn = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
                if (btn) {
                  btn.click();
                  submitted = true;
                }
              }
            }
            atkMsg = [...g.messages.values()]
              .reverse()
              .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
            if (atkMsg) break;
          }
          return {
            ok: Boolean(atkMsg),
            weaponId: w.id,
            atkMsgId: atkMsg?.id ?? null,
            tgtTokId: tgtTok.id,
            origVit,
            origWnd
          };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        if (setup.atkMsgId) createdIds.push(setup.atkMsgId);
        if (!setup.ok) return { status: "fail", reason: setup.reason ?? "Burst attack setup failed." };

        // Resolve BEFORE starting the post-resolution damage budget counter (Resolve sets attackResolution.hits = 3)
        const alreadyResolved = await gcPage.evaluate(
          id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
          setup.atkMsgId
        );
        if (!alreadyResolved) {
          const resBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] button.sc2-primary-action`)
            .filter({ hasText: /Resolve/i })
            .first();
          if ((await resBtn.count()) > 0 && (await resBtn.isVisible().catch(() => false))) {
            await resBtn.click({ timeout: 5000 });
          }
          await gcPage
            .waitForFunction(
              id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
              setup.atkMsgId,
              { timeout: 6000 }
            )
            .catch(() => {});
        }
        await gcPage.waitForTimeout(450);

        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter("GC1-3hit-burst");
        await startDomAccounting(gcPage);

        // 1. Roll 3 damage (Shift-click)
        const rollBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        await rollBtn.waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
        if ((await rollBtn.count()) === 0) {
          const atkFlags = await gcPage.evaluate(
            id => ({
              attackResolution: globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution ?? null,
              fireAction: globalThis.game.messages.get(id)?.flags?.spycraft2?.attackContext?.fireAction ?? null,
              btns: [...document.querySelectorAll(`#chat .chat-log .chat-message[data-message-id="${id}"] button`)].map(
                b => b.textContent?.trim()
              )
            }),
            setup.atkMsgId
          );
          return {
            status: "fail",
            reason: `Precondition not observed: Roll damage for 3 hits button missing (${JSON.stringify(atkFlags)}).`
          };
        }
        await clickTracked(gcPage, rollBtn, counter, "burst-roll-3", { modifiers: ["Shift"] });
        await gcPage.waitForTimeout(450);
        const burstDmgDlgOk = gcPage
          .locator(
            'dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"]), dialog[open]:not(.closing) footer button[data-action="ok"]'
          )
          .last();
        if ((await burstDmgDlgOk.count()) > 0 && (await burstDmgDlgOk.isVisible().catch(() => false))) {
          await clickTracked(gcPage, burstDmgDlgOk, counter, "burst-roll-3-dialog-ok");
        }
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return (
                [...globalThis.game.messages.values()].filter(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
                ).length >= 3
              );
            },
            beforeDmg,
            { timeout: 30000 }
          )
          .catch(() => {});
        const dmgCards = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")
            .map(m => ({ id: m.id, total: Number(m.rolls?.[0]?.total ?? 0) }));
        }, beforeDmg);
        createdIds.push(...dmgCards.map(c => c.id));

        // 2. Apply all from the latest visible damage card (#907, 0 scrolling, NO single-card Apply fallback!)
        const latestDmgId = dmgCards.at(-1)?.id ?? setup.atkMsgId;
        const batchApplyBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${latestDmgId}"] button`)
          .filter({ hasText: /Apply.*all|Apply \d/i })
          .first();
        await batchApplyBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await batchApplyBtn.count()) === 0) {
          const cardDiag = await gcPage.evaluate(
            ({ id, atkId }) => ({
              btns: [...document.querySelectorAll(`#chat .chat-log .chat-message[data-message-id="${id}"] button`)].map(
                b => b.textContent?.trim()
              ),
              atkRes: globalThis.game.messages.get(atkId)?.flags?.spycraft2?.attackResolution ?? null
            }),
            { id: latestDmgId, atkId: setup.atkMsgId }
          );
          return {
            status: "fail",
            reason: `Precondition not observed: batch Apply all button missing on latest 3-hit Burst damage card (btns=${JSON.stringify(cardDiag.btns)}, dmgCount=${dmgCards.length}, atkHits=${cardDiag.atkRes?.hits ?? null}).`
          };
        }
        await clickTracked(gcPage, batchApplyBtn, counter, "burst-apply-all");
        await gcPage
          .waitForFunction(
            dIds =>
              dIds.every(
                id =>
                  Object.keys(globalThis.game.messages.get(id)?.flags?.spycraft2?.damageAppliedBy ?? {}).length === 1
              ),
            dmgCards.map(c => c.id),
            { timeout: 20000 }
          )
          .catch(() => {});

        const evalRes = evaluateInteractionBudget(mergeDomIntoCounter(counter, await readDomAccounting(gcPage)), {
          maxActivations: 2,
          requireNoMandatoryScroll: true
        });
        const after = await gcPage.evaluate(
          ({ fx, tid, dIds }) => {
            const g = globalThis.game;
            const tok = g.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
            const appliedCounts = dIds.map(
              id => Object.keys(g.messages.get(id)?.flags?.spycraft2?.damageAppliedBy ?? {}).length
            );
            return {
              vitAfter: Number(tok?.actor?.system?.vitality?.value ?? 0),
              wndAfter: Number(tok?.actor?.system?.wounds?.value ?? 0),
              appliedCounts
            };
          },
          { fx: fixtures, tid: setup.tgtTokId, dIds: dmgCards.map(c => c.id) }
        );
        const sumDamage = dmgCards.reduce((acc, c) => acc + c.total, 0);
        const actualLost = setup.origVit - after.vitAfter + (setup.origWnd - after.wndAfter);
        const maxPossibleLoss = setup.origVit + setup.origWnd;
        const expectedLoss = Math.min(sumDamage, maxPossibleLoss);
        const eachAppliedOnce = dmgCards.length === 3 && after.appliedCounts.every(n => n === 1);
        const ok = dmgCards.length === 3 && eachAppliedOnce && actualLost === expectedLoss && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `3-hit Burst failed (cards=${dmgCards.length}/3, appliedOnce=${eachAppliedOnce}, lost=${actualLost}/${expectedLoss}, ${evalRes.violations.join("; ")}).`,
          evidence: { dmgCards, sumDamage, actualLost, expectedLoss, after, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId, ids }) => {
              const g = globalThis.game;
              if (wId)
                await g.actors
                  .get(fx.p1SampleId)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              for (const id of ids)
                await g.messages
                  .get(id)
                  ?.delete?.()
                  .catch(() => {});
            },
            { fx: fixtures, wId: tempWeaponId, ids: createdIds }
          )
          .catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
      }
    }
  );

  // 10. GC: Prepared mob attack via real Console button (<= 2, every pair rolled!) + NPC placement (<= 2) & Escape cancel (0 writes)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-prepared-mob-and-placement",
      title: "GC prepared mob attack (<= 2, all pairs) via real Console button + NPC placement (<= 2) and Escape cancel"
    },
    async () => {
      const createdMsgIds = [];
      let placedTokIds = [];
      let extraMobTokIds = [];
      let extraMobCombatantIds = [];
      let origCombatSnapshot = null;
      let origPlaceState = null;
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });

        // Capture clean combat snapshot BEFORE Part A mutates guard initiatives or spawns extra mob combatants.
        origCombatSnapshot = await gcPage.evaluate(fx => {
          const c = globalThis.game.combats.get(fx.combatId);
          const obj = c ? c.toObject() : null;
          if (obj) delete obj._id;
          return obj;
        }, fixtures);

        // Part A: Prepared mob attack via real GC Console [data-action="mobAttack"] button (<= 2)
        const mobSetup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const baseGuardTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const existingGuards = [...combat.combatants].filter(c => c.actorId === fx.npcs.gradedStandard);
          const spawnedTokIds = [];
          const spawnedCombIds = [];
          const sharedInit = Number(existingGuards[0]?.initiative ?? 15);
          // Ensure at least 3 guards on the same initiative so GC Console renders the real mobAttack button
          const need = Math.max(0, 3 - existingGuards.length);
          if (need > 0 && baseGuardTok) {
            const toCreate = [];
            for (let i = 0; i < need; i++) {
              const obj = baseGuardTok.toObject();
              delete obj._id;
              obj.name = `Mob Guard ${i + 2}`;
              obj.x = (p1Tok?.x ?? 200) + 100;
              obj.y = (p1Tok?.y ?? 200) + (i + 1) * 100;
              obj.elevation = 0;
              obj.actorLink = false;
              toCreate.push(obj);
            }
            const createdToks = await scene.createEmbeddedDocuments("Token", toCreate);
            spawnedTokIds.push(...createdToks.map(t => t.id));
            const createdCombs = await combat.createEmbeddedDocuments(
              "Combatant",
              createdToks.map(t => ({
                actorId: fx.npcs.gradedStandard,
                tokenId: t.id,
                sceneId: scene.id,
                initiative: sharedInit
              }))
            );
            spawnedCombIds.push(...createdCombs.map(c => c.id));
          }
          const guards = [...combat.combatants].filter(c => c.actorId === fx.npcs.gradedStandard && !c.hidden);
          const mobSize = Math.min(3, guards.length);
          for (const gc of guards.slice(0, mobSize)) {
            await gc.update({ initiative: 99 });
            await gc.unsetFlag("spycraft2", "actions").catch(() => {});
          }
          await new Promise(r => setTimeout(r, 300));
          combat.setupTurns?.();
          const idx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard && !c.hidden);
          if (idx >= 0) await combat.update({ turn: idx });
          await new Promise(r => setTimeout(r, 400));
          const guardToks = [...scene.tokens].filter(t => t.actorId === fx.npcs.gradedStandard);
          if (p1Tok) {
            await p1Tok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
            for (let i = 0; i < guardToks.length; i++) {
              await guardToks[i].update(
                { x: 400, y: 1100 + i * 100, elevation: 0, hidden: false },
                { animate: false, teleport: true }
              );
              const pistol = guardToks[i].actor?.items?.find(
                it => it.type === "weapon" && /Service Pistol/i.test(it.name)
              );
              if (pistol) await pistol.update({ "system.shotsLoaded": 10 }).catch(() => {});
            }
          }
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          return { mobSize, spawnedTokIds, spawnedCombIds, beforeIds: [...g.messages.keys()] };
        }, fixtures);
        extraMobTokIds = mobSetup.spawnedTokIds ?? [];
        extraMobCombatantIds = mobSetup.spawnedCombIds ?? [];
        await gcPage.waitForTimeout(450);

        const mobPlayTab = gcPage
          .locator('.gc-console button[data-action="shellView"][data-view="play"]:visible')
          .first();
        if ((await mobPlayTab.count()) > 0) {
          await mobPlayTab.click({ timeout: 4000 }).catch(() => {});
          await gcPage.waitForTimeout(350);
        }
        const mobBtn = gcPage.locator('.gc-console button[data-action="mobAttack"]:visible').first();
        if ((await mobBtn.count()) === 0) {
          const consoleBtns = await gcPage.evaluate(() =>
            [...document.querySelectorAll(".gc-console button[data-action]")].map(
              b => `${b.dataset.action}:${b.offsetParent !== null}`
            )
          );
          return {
            status: "fail",
            reason: `Precondition not observed: visible [data-action='mobAttack'] button missing in GC Console (btns=${JSON.stringify(consoleBtns)}).`
          };
        }
        const mobCounter = createInteractionCounter("GC1-mob-attack");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, mobBtn, mobCounter, "open-mob-dialog");
        const mobDlg = gcPage.locator("dialog[open]:not(.closing)").last();
        await mobDlg.waitFor({ state: "visible", timeout: 5000 });
        const mobSubmit = mobDlg.locator(DIALOG_OK_SEL).last();
        const mobDialogSummary = await mobDlg.evaluate(d => ({
          title: d.querySelector(".window-title, header h1, h2")?.textContent?.trim() ?? "",
          text: (d.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 260)
        }));
        // Parse exact standing mob count from the real mob dialog title ("... (×N)"), requiring >= 2 pairs
        const titleMatch = mobDialogSummary.title.match(/[×x](\d+)/i);
        const expectedMobPairs = titleMatch ? Number(titleMatch[1]) : mobSetup.mobSize;
        await setForcedD20(gcPage, 10);
        await clickTracked(gcPage, mobSubmit, mobCounter, "submit-mob-dialog");
        await gcPage
          .waitForFunction(
            ({ prev, expected }) => {
              const s = new Set(prev);
              return (
                [...globalThis.game.messages.values()].filter(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
                ).length >= expected
              );
            },
            { prev: mobSetup.beforeIds, expected: expectedMobPairs },
            { timeout: 12000 }
          )
          .catch(() => {});
        const mobEval = evaluateInteractionBudget(mergeDomIntoCounter(mobCounter, await readDomAccounting(gcPage)), {
          maxActivations: 2,
          requireNoMandatoryScroll: true
        });
        const mobAttacks = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")
            .map(m => m.id);
        }, mobSetup.beforeIds);
        createdMsgIds.push(...mobAttacks);
        // Wait for pending mob batch and active operationJournal entries to settle before Part B deletes combat.
        let mobSettleDiag = null;
        for (let i = 0; i < 50; i++) {
          mobSettleDiag = await gcPage.evaluate(async cid => {
            const { inspectPendingMobBatch } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
            const c = globalThis.game.combats.get(cid);
            const pending = c ? inspectPendingMobBatch(c, { messages: globalThis.game.messages }) : null;
            const batchDone =
              pending === null ||
              (pending.advancePending === false &&
                pending.needsReviewPairs.length === 0 &&
                pending.unfinishedPairs.every(p => p.state === "action-paid" && p.actionPaid && p.ammoPaid));
            const entries = Object.values(globalThis.game.settings.get("spycraft2", "operationJournal")?.entries ?? {});
            const active = entries.filter(e => ["claimed", "applying", "undoing"].includes(e?.state)).length;
            return { settled: batchDone && active === 0, pending: Boolean(pending), batchDone, active };
          }, fixtures.combatId);
          if (mobSettleDiag.settled) break;
          await gcPage.waitForTimeout(200);
        }
        await clearForcedD20(gcPage).catch(() => {});
        if (!mobSettleDiag?.settled) {
          return {
            status: "fail",
            reason: `Precondition not observed: mob batch or operationJournal did not settle (${JSON.stringify(mobSettleDiag)}).`
          };
        }

        // Part B: Prepared NPC placement via real GC Console Play button (<= 2) + Escape cancel with zero writes!
        origPlaceState = await gcPage.evaluate(async () => {
          const g = globalThis.game;
          const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          return {
            origMission: structuredClone(g.settings.get("spycraft2", "mission") ?? {}),
            origSceneState: structuredClone(getSceneState())
          };
        });
        await gcPage.evaluate(
          async ({ fx, origMission, origSceneState }) => {
            const g = globalThis.game;
            const { setSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
            const c = g.combats.get(fx.combatId);
            if (c) await c.delete();
            const npc = g.actors.get(fx.npcs.ungradedStandard);
            const next = structuredClone(origMission);
            next.status = "active";
            next.antagonists = [...(next.antagonists ?? []), { key: "g4-prep-npc", uuid: npc.uuid, name: npc.name }];
            next.storyScenes = {
              ...(next.storyScenes ?? {}),
              g4PlaceScene: {
                id: "g4PlaceScene",
                kind: "scene",
                number: 99,
                title: "Gate 4 Placement Scene",
                maps: [fx.scenes.tactical],
                antagonists: [{ key: "g4-prep-npc", place: 5, map: fx.scenes.tactical }],
                played: { order: 99, counted: true }
              }
            };
            await g.settings.set("spycraft2", "mission", next);
            await setSceneState({ ...(origSceneState ?? {}), storySceneId: "g4PlaceScene" });
            const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
            const pop = await openGCConsole({ window: true });
            pop?.setPosition?.({ left: 40, top: 20, height: 420 });
          },
          { fx: fixtures, origMission: origPlaceState.origMission, origSceneState: origPlaceState.origSceneState }
        );
        await gcPage.waitForTimeout(450);
        const playTab = gcPage.locator('.gc-console button[data-action="shellView"][data-view="play"]:visible').first();
        if ((await playTab.count()) > 0) {
          await playTab.click({ timeout: 4000 }).catch(() => {});
          await gcPage.waitForTimeout(350);
        }
        const beforeTokIds = await gcPage.evaluate(
          fx => [...globalThis.game.scenes.get(fx.scenes.tactical).tokens.keys()],
          fixtures
        );
        const placeBtn = gcPage.locator('.gc-console button[data-action="placePreparedNpc"]:visible').first();
        const placeAction = (await placeBtn.count()) > 0 ? await placeBtn.getAttribute("data-action") : null;
        const expectedPlaceCount =
          (await placeBtn.count()) > 0 ? Number(await placeBtn.getAttribute("data-count")) || 0 : 0;
        let escCancelZeroWrites = false;
        let placeEval = null;
        let placedNew = [];
        if ((await placeBtn.count()) > 0) {
          // B1: Escape cancels placement with zero writes
          await placeBtn.click({ timeout: 4000 });
          await gcPage.waitForTimeout(300);
          await gcPage.keyboard.press("Escape");
          await gcPage.waitForTimeout(350);
          const afterEscIds = await gcPage.evaluate(
            fx => [...globalThis.game.scenes.get(fx.scenes.tactical).tokens.keys()],
            fixtures
          );
          escCancelZeroWrites = afterEscIds.length === beforeTokIds.length;

          // B2: Real placement (<= 2 activations: click placePreparedNpc + unobstructed canvas click)
          const placeCounter = createInteractionCounter("GC1-npc-placement");
          await startDomAccounting(gcPage);
          await clickTracked(gcPage, placeBtn, placeCounter, "click-place-npc");
          await gcPage.waitForTimeout(350);
          const pt = await gcPage.evaluate(() => {
            for (const sy of [520, 580, 640]) {
              for (const sx of [300, 480, 660]) {
                const el = document.elementFromPoint(sx, sy);
                if (el && (el.id === "board" || el.tagName === "CANVAS")) return { x: sx, y: sy };
              }
            }
            return { x: 660, y: 580 };
          });
          await gcPage.mouse.click(pt.x, pt.y);
          placeCounter.recordClick("canvas-place-npc");
          await gcPage
            .waitForFunction(
              ({ fx, prev, expected }) => {
                const s = new Set(prev);
                const matching = [...globalThis.game.scenes.get(fx.scenes.tactical).tokens.values()].filter(
                  t =>
                    !s.has(t.id) &&
                    t.actorId === fx.npcs.ungradedStandard &&
                    t.flags?.spycraft2?.preparedAntagonistKey === "g4-prep-npc"
                );
                return expected > 0 && matching.length >= expected;
              },
              { fx: fixtures, prev: beforeTokIds, expected: expectedPlaceCount },
              { timeout: 6000 }
            )
            .catch(() => {});
          placeEval = evaluateInteractionBudget(mergeDomIntoCounter(placeCounter, await readDomAccounting(gcPage)), {
            maxActivations: 2,
            requireNoMandatoryScroll: true
          });
          const placedSummary = await gcPage.evaluate(
            ({ fx, prev }) => {
              const s = new Set(prev);
              const added = [...globalThis.game.scenes.get(fx.scenes.tactical).tokens.values()].filter(
                t => !s.has(t.id)
              );
              const matching = added.filter(
                t =>
                  t.actorId === fx.npcs.ungradedStandard && t.flags?.spycraft2?.preparedAntagonistKey === "g4-prep-npc"
              );
              return { allAddedIds: added.map(t => t.id), matchingIds: matching.map(t => t.id) };
            },
            { fx: fixtures, prev: beforeTokIds }
          );
          placedNew = placedSummary.matchingIds;
          placedTokIds = placedSummary.allAddedIds;
        }

        const mobOk = expectedMobPairs >= 2 && mobAttacks.length === expectedMobPairs && mobEval.pass;
        const placeOk =
          escCancelZeroWrites &&
          expectedPlaceCount >= 2 &&
          placedNew.length === expectedPlaceCount &&
          Boolean(placeEval?.pass);
        const ok = mobOk && placeOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Mob/placement failed (mobOk=${mobOk} [attacks=${mobAttacks.length}/${expectedMobPairs}, ${mobEval.measured.activations}/2], placeOk=${placeOk} [escZero=${escCancelZeroWrites}, placed=${placedNew.length}/${expectedPlaceCount}, ${placeEval?.measured?.activations ?? "?"}/2]).`,
          evidence: {
            mobSetup,
            expectedMobPairs,
            mobDialogSummary,
            mobAttacks,
            mobEval,
            placeAction,
            expectedPlaceCount,
            escCancelZeroWrites,
            placedNew,
            placeEval
          }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        if (placedTokIds.length) {
          await gcPage
            .evaluate(
              ({ fx, ids }) => globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", ids),
              { fx: fixtures, ids: placedTokIds }
            )
            .catch(() => {});
          await gcPage.waitForTimeout(300);
        }
        let combatRecreated = false;
        if (origPlaceState) {
          await gcPage
            .evaluate(async st => {
              const { setSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
              if (st.origMission) await globalThis.game.settings.set("spycraft2", "mission", st.origMission);
              if (st.origSceneState) await setSceneState(st.origSceneState);
            }, origPlaceState)
            .catch(() => {});
          const restoredCombatId = await restoreCombatIfDeleted(gcPage, origCombatSnapshot, fixtures.combatId);
          if (restoredCombatId) {
            fixtures.combatId = restoredCombatId;
            combatRecreated = true;
          }
        }
        if (!combatRecreated && extraMobCombatantIds.length) {
          await gcPage
            .evaluate(
              ({ fx, ids }) => globalThis.game.combats.get(fx.combatId)?.deleteEmbeddedDocuments("Combatant", ids),
              { fx: fixtures, ids: extraMobCombatantIds }
            )
            .catch(() => {});
        }
        if (!combatRecreated && origCombatSnapshot?.combatants?.length) {
          await gcPage
            .evaluate(
              async ({ fx, origCombatants }) => {
                const combat = globalThis.game.combats.get(fx.combatId);
                if (!combat) return;
                const updates = origCombatants
                  .filter(c => combat.combatants.get(c._id))
                  .map(c => ({ _id: c._id, initiative: c.initiative ?? null }));
                if (updates.length) await combat.updateEmbeddedDocuments("Combatant", updates);
              },
              { fx: fixtures, origCombatants: origCombatSnapshot.combatants }
            )
            .catch(() => {});
        }
        if (extraMobTokIds.length) {
          await gcPage
            .evaluate(
              ({ fx, ids }) => globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", ids),
              { fx: fixtures, ids: extraMobTokIds }
            )
            .catch(() => {});
        }
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdMsgIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 11. GC: Suppressive Fire via Token HUD Weapons menu (#912, <= 3) + ordinary opposed maneuver (<= 4)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-gc-suppressive-fire-and-maneuver",
      title: "GC Suppressive Fire via Token HUD Weapons menu (<= 3) + ordinary opposed maneuver (<= 4)"
    },
    async () => {
      let tempWeaponId = null;
      let fireRegionUuid = null;
      let checkBeforeMsgIds = null;
      const createdMsgIds = [];
      try {
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });

        // Part A: Suppressive Fire via Token HUD Weapons menu (#912, <= 3 activations, 0 dialogs)
        const supSetup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.p1SampleId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry || !atkTok) return null;
          await atkTok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          globalThis.canvas?.tokens?.activate?.();
          globalThis.canvas?.tokens?.placeables?.find(p => p.id === atkTok.id)?.control?.({ releaseOthers: true });
          await attacker.update({ "system.proficiencies.rifle": true, "system.proficiencies.heavy": true });
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.document.actorId === fx.p1SampleId);
          await globalThis.canvas?.animatePan?.({ x: 450, y: 1150, scale: 1, duration: 0 });
          globalThis.canvas?.tokens?.activate?.();
          tok?.control?.({ releaseOthers: true });
          if (tok) await globalThis.canvas?.hud?.token?.bind?.(tok);
          return { weaponId: w.id, beforeIds: [...g.messages.keys()] };
        }, fixtures);
        if (!supSetup)
          return { status: "fail", reason: "Precondition not observed: Suppressive Fire weapon setup failed." };
        tempWeaponId = supSetup.weaponId;
        checkBeforeMsgIds = supSetup.beforeIds;
        await gcPage.waitForTimeout(450);

        const supCounter = createInteractionCounter("GC1-suppressive-fire");
        await startDomAccounting(gcPage);
        // 1. Open Token HUD Weapons menu (#912)
        const weaponsMenuBtn = gcPage.locator('#token-hud button[data-hud-menu="weapons"]:visible').first();
        if ((await weaponsMenuBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Token HUD Weapons menu button missing."
          };
        }
        await clickTracked(gcPage, weaponsMenuBtn, supCounter, "open-hud-weapons-menu");
        // 2. Click direct Suppressive Fire action for the seeded weapon (0 dialogs)
        const supHudBtn = gcPage
          .locator(`button[data-hud-action="suppressiveFire"][data-item-id="${supSetup.weaponId}"]:visible`)
          .first();
        await supHudBtn.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
        if ((await supHudBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Token HUD Suppressive Fire button missing for seeded weapon."
          };
        }
        await clickTracked(gcPage, supHudBtn, supCounter, "hud-suppressive-fire");
        // 3. Real single-square canvas pointer click (pickSquares commits on pointerdown+pointerup)
        await gcPage.waitForTimeout(350);
        await gcPage.bringToFront();
        const sqPt = await worldPointToScreen(gcPage, 550, 1150, { pan: false });
        if (!sqPt)
          return { status: "fail", reason: "Precondition not observed: could not project suppression square." };
        await gcPage.mouse.click(sqPt.x, sqPt.y);
        supCounter.recordClick("pick-suppressive-square");
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m =>
                  !s.has(m.id) &&
                  m.flags?.spycraft2?.suppression?.regionUuid &&
                  m.flags?.spycraft2?.suppression?.placement === "paid"
              );
            },
            supSetup.beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        const supEval = evaluateInteractionBudget(mergeDomIntoCounter(supCounter, await readDomAccounting(gcPage)), {
          maxActivations: 3,
          requireNoMandatoryScroll: true
        });
        const supCard = await gcPage.evaluate(
          ({ prev, fx, weaponId }) => {
            const s = new Set(prev);
            const m = [...globalThis.game.messages.values()]
              .reverse()
              .find(x => !s.has(x.id) && x.flags?.spycraft2?.suppression?.regionUuid);
            if (!m) return null;
            const sup = m.flags.spycraft2.suppression;
            const regionUuid = sup.regionUuid;
            const w = globalThis.game.actors.get(fx.p1SampleId)?.items?.get(weaponId);
            return {
              id: m.id,
              regionUuid,
              placement: sup.placement ?? null,
              regionExists: Boolean(globalThis.fromUuidSync?.(regionUuid)),
              shotsLoaded: w?.system?.shotsLoaded ?? null
            };
          },
          { prev: supSetup.beforeIds, fx: fixtures, weaponId: supSetup.weaponId }
        );
        if (supCard) {
          createdMsgIds.push(supCard.id);
          fireRegionUuid = supCard.regionUuid;
        }

        // Part B: End-to-end Bull Rush per #834 step budget:
        // Attacker roll <= 4, Defender resist (separate participant), Compare <= 2, Apply <= 2.
        await closeOpenWindows(gcPage);
        await clearCanvasSelection(gcPage);
        const manSetup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const a = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const d = [...scene.tokens].find(t => t.actorId === fx.p2SampleId);
          if (!a || !d) return null;
          // Clear any bystander tokens from the push lane (x >= 500, y === 1100).
          for (const t of scene.tokens) {
            if (t.id !== a.id && t.id !== d.id && t.y === 1100 && t.x >= 500 && t.x <= 900) {
              await t.update({ y: 900 }, { animate: false, teleport: true });
            }
          }
          await a.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await d.update({ x: 400, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          g.user?.updateTokenTargets?.([]);
          const sheet = await g.actors.get(fx.p1SampleId)?.sheet?.render?.({ force: true });
          sheet?.setPosition?.({ left: 40, top: 40, height: "auto" });
          return { atkTokId: a.id, defTokId: d.id, defX0: 400 };
        }, fixtures);
        if (!manSetup?.defTokId) {
          return { status: "fail", reason: "Precondition not observed: Bull Rush attacker/defender token missing." };
        }
        await gcPage.waitForTimeout(450);
        const openAthleticsTab = async () => {
          const btn = gcPage
            .locator('.spycraft2.sheet.agent button[data-action="rollSkill"][data-skill="athletics"]:visible')
            .first();
          if ((await btn.count()) === 0) {
            const tab = gcPage.locator('.spycraft2.sheet.agent [data-tab="skills"]').first();
            if ((await tab.count()) > 0) {
              await tab.click({ timeout: 4000 });
              await gcPage.waitForTimeout(300);
            }
          }
          await gcPage.evaluate(() => {
            for (const el of document.querySelectorAll(".spycraft2.sheet.agent, .spycraft2.sheet.agent *")) {
              if (el.scrollTop) el.scrollTop = 0;
            }
          });
        };
        await openAthleticsTab();
        await setForcedD20(gcPage, 19);
        const beforeManIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const manCounter = createInteractionCounter("GC1-bull-rush-attack");
        await startDomAccounting(gcPage);
        const manTgt = await targetTokenOnCanvas(gcPage, manSetup.defTokId, manCounter, "target-bull-rush-opponent");
        if (!manTgt.ok) return { status: "fail", reason: manTgt.reason };
        const athBtn = gcPage
          .locator('.spycraft2.sheet.agent button[data-action="rollSkill"][data-skill="athletics"]:visible')
          .first();
        if ((await athBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Athletics button missing on attacker sheet." };
        }
        await clickTracked(gcPage, athBtn, manCounter, "open-athletics-dialog");
        const manDlg = gcPage.locator("dialog[open]:not(.closing)").last();
        await manDlg.waitFor({ state: "visible", timeout: 5000 });
        await gcPage.waitForTimeout(150);
        const checkSel = manDlg.locator('select[name="check"]').first();
        if ((await checkSel.count()) === 0) {
          await readDomAccounting(gcPage);
          return { status: "fail", reason: "Precondition not observed: maneuver check <select> missing." };
        }
        await selectTracked(gcPage, checkSel, "bull-rush", manCounter, "select-bull-rush");
        await gcPage.waitForTimeout(250);
        const onFoot = manDlg.locator('input[name="bullRushAttackOnFootConfirmed"]').first();
        if ((await onFoot.count()) > 0 && !(await onFoot.isChecked().catch(() => false))) {
          await clickTracked(gcPage, onFoot, manCounter, "confirm-bull-rush-on-foot");
        }
        const manOkBtn = manDlg.locator(DIALOG_OK_SEL).last();
        await clickTracked(gcPage, manOkBtn, manCounter, "submit-bull-rush");
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.bullRushAttack
              );
            },
            beforeManIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        const manCard = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          const m = [...globalThis.game.messages.values()]
            .reverse()
            .find(x => !s.has(x.id) && x.flags?.spycraft2?.bullRushAttack);
          return m ? { id: m.id, uuid: m.uuid, flavor: String(m.flavor ?? "") } : null;
        }, beforeManIds);
        if (manCard) createdMsgIds.push(manCard.id);
        const manEval = evaluateInteractionBudget(mergeDomIntoCounter(manCounter, await readDomAccounting(gcPage)), {
          maxActivations: 4,
          requireNoMandatoryScroll: true
        });

        // Step B2: Defender opposing resistance roll (separate participant via real UI; measured separately).
        await closeOpenWindows(gcPage);
        await gcPage.evaluate(async fx => {
          globalThis.game.user?.updateTokenTargets?.([]);
          const sheet = await globalThis.game.actors.get(fx.p2SampleId)?.sheet?.render?.({ force: true });
          sheet?.setPosition?.({ left: 40, top: 40, height: "auto" });
        }, fixtures);
        await gcPage.waitForTimeout(400);
        await openAthleticsTab();
        await setForcedD20(gcPage, 2);
        const beforeDefIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const defCounter = createInteractionCounter("Defender-resist-bull-rush");
        await startDomAccounting(gcPage);
        const defTgt = await targetTokenOnCanvas(gcPage, manSetup.atkTokId, defCounter, "target-bull-rush-attacker");
        if (!defTgt.ok) return { status: "fail", reason: defTgt.reason };
        const defAthBtn = gcPage
          .locator('.spycraft2.sheet.agent button[data-action="rollSkill"][data-skill="athletics"]:visible')
          .first();
        await clickTracked(gcPage, defAthBtn, defCounter, "open-defender-athletics");
        const defDlg = gcPage.locator("dialog[open]:not(.closing)").last();
        await defDlg.waitFor({ state: "visible", timeout: 5000 });
        await gcPage.waitForTimeout(150);
        const defCheckSel = defDlg.locator('select[name="check"]').first();
        await selectTracked(gcPage, defCheckSel, "resist-bull-rush", defCounter, "select-resist-bull-rush");
        await gcPage.waitForTimeout(250);
        const defOnFoot = defDlg.locator('input[name="bullRushOnFootConfirmed"]').first();
        if ((await defOnFoot.count()) > 0 && !(await defOnFoot.isChecked().catch(() => false))) {
          await clickTracked(gcPage, defOnFoot, defCounter, "confirm-resist-on-foot");
        }
        const defOkBtn = defDlg.locator(DIALOG_OK_SEL).last();
        await clickTracked(gcPage, defOkBtn, defCounter, "submit-resist-bull-rush");
        await gcPage
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.bullRushDefense
              );
            },
            beforeDefIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        const defCard = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          const m = [...globalThis.game.messages.values()]
            .reverse()
            .find(x => !s.has(x.id) && x.flags?.spycraft2?.bullRushDefense);
          return m ? { id: m.id, uuid: m.uuid } : null;
        }, beforeDefIds);
        if (defCard) createdMsgIds.push(defCard.id);
        const defSnap = mergeDomIntoCounter(defCounter, await readDomAccounting(gcPage));

        // Step B3: Compare (<= 2 activations, 0 scroll: card button -> dialog Compare).
        await closeOpenWindows(gcPage);
        const cmpCounter = createInteractionCounter("GC1-bull-rush-compare");
        await startDomAccounting(gcPage);
        if (manCard && defCard) {
          const cmpBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${manCard.id}"] button`)
            .filter({ hasText: /Compare with an opposing check/i })
            .first();
          await cmpBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
          if ((await cmpBtn.count()) > 0) {
            await clickTracked(gcPage, cmpBtn, cmpCounter, "click-compare-opposed");
            const cmpOk = gcPage.locator('dialog[open]:not(.closing) button[data-action="ok"]').last();
            await cmpOk.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
            if ((await cmpOk.count()) > 0) {
              await clickTracked(gcPage, cmpOk, cmpCounter, "confirm-compare-opposed");
              await gcPage
                .waitForFunction(
                  ({ id, dUuid }) => globalThis.game.messages.get(id)?.flags?.spycraft2?.opposed?.messageUuid === dUuid,
                  { id: manCard.id, dUuid: defCard.uuid },
                  { timeout: 6000 }
                )
                .catch(() => {});
            }
          }
        }
        const cmpEval = evaluateInteractionBudget(mergeDomIntoCounter(cmpCounter, await readDomAccounting(gcPage)), {
          maxActivations: 2,
          requireNoMandatoryScroll: true
        });
        const opposedFlag = manCard
          ? await gcPage.evaluate(id => globalThis.game.messages.get(id)?.flags?.spycraft2?.opposed ?? null, manCard.id)
          : null;

        // Step B4: Apply Bull Rush (<= 2 activations, 0 scroll: card button -> confirmation dialog).
        const applyCounter = createInteractionCounter("GC1-bull-rush-apply");
        await startDomAccounting(gcPage);
        if (manCard && opposedFlag?.outcome === "won") {
          const applyBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${manCard.id}"] button`)
            .filter({ hasText: /Apply Bull Rush/i })
            .first();
          await applyBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
          if ((await applyBtn.count()) > 0) {
            await clickTracked(gcPage, applyBtn, applyCounter, "click-apply-bull-rush");
            const applyOk = gcPage.locator('dialog[open]:not(.closing) button[data-action="ok"]').last();
            await applyOk.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
            if ((await applyOk.count()) > 0) {
              await clickTracked(gcPage, applyOk, applyCounter, "confirm-apply-bull-rush");
              await gcPage
                .waitForFunction(
                  ({ fx, tid, x0 }) => {
                    const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
                    const hasSprawled = Boolean(
                      tok?.actor?.statuses?.has?.("sprawled") ||
                      [...(tok?.actor?.effects ?? [])].some(e => !e.disabled && /sprawled/i.test(e.name ?? ""))
                    );
                    return Number(tok?.x ?? x0) > x0 && hasSprawled;
                  },
                  { fx: fixtures, tid: manSetup.defTokId, x0: manSetup.defX0 },
                  { timeout: 6000 }
                )
                .catch(() => {});
            }
          }
        }
        const applyEval = evaluateInteractionBudget(
          mergeDomIntoCounter(applyCounter, await readDomAccounting(gcPage)),
          { maxActivations: 2, requireNoMandatoryScroll: true }
        );
        const rushResult = await gcPage.evaluate(
          ({ fx, tid, mId }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
            const hasSprawled = Boolean(
              tok?.actor?.statuses?.has?.("sprawled") ||
              [...(tok?.actor?.effects ?? [])].some(e => !e.disabled && /sprawled/i.test(e.name ?? ""))
            );
            return {
              defXAfter: Number(tok?.x ?? -1),
              hasSprawled,
              rushState: globalThis.game.messages.get(mId)?.flags?.spycraft2?.rushGroup?.state ?? null
            };
          },
          { fx: fixtures, tid: manSetup.defTokId, mId: manCard?.id ?? "" }
        );

        const supOk =
          Boolean(supCard?.regionUuid) &&
          supCard.placement === "paid" &&
          supCard.regionExists === true &&
          supCard.shotsLoaded === 25 &&
          supEval.measured.dialogTransitions === 0 &&
          supEval.pass;
        const manOk =
          Boolean(manCard) &&
          /bull rush/i.test(manCard.flavor) &&
          manEval.pass &&
          Boolean(defCard) &&
          opposedFlag?.messageUuid === defCard?.uuid &&
          opposedFlag?.outcome === "won" &&
          cmpEval.pass &&
          applyEval.pass &&
          rushResult.defXAfter > manSetup.defX0 &&
          rushResult.hasSprawled &&
          rushResult.rushState === "applied";
        const ok = supOk && manOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Suppressive/maneuver failed (supOk=${supOk} [${supEval.measured.activations}/3], manOk=${manOk} [atk=${manEval.measured.activations}/4, cmp=${cmpEval.measured.activations}/2, apply=${applyEval.measured.activations}/2, x=${rushResult.defXAfter}, sprawled=${rushResult.hasSprawled}]).`,
          evidence: {
            supCard,
            supEval,
            manCard,
            manEval,
            defCard,
            defSnap,
            opposedFlag,
            cmpEval,
            applyEval,
            rushResult
          }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetConsoleHeight(gcPage);
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, rUuid, wId, ids, beforeIds }) => {
              const g = globalThis.game;
              if (rUuid) {
                const reg = await globalThis.fromUuid(rUuid);
                await reg?.delete?.().catch(() => {});
                await new Promise(r => setTimeout(r, 300));
              }
              if (wId)
                await g.actors
                  .get(fx.p1SampleId)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              const toDelete = new Set(ids);
              if (Array.isArray(beforeIds)) {
                const prev = new Set(beforeIds);
                for (const id of g.messages.keys()) if (!prev.has(id)) toDelete.add(id);
              }
              for (const id of toDelete)
                await g.messages
                  .get(id)
                  ?.delete?.()
                  .catch(() => {});
            },
            { fx: fixtures, rUuid: fireRegionUuid, wId: tempWeaponId, ids: createdMsgIds, beforeIds: checkBeforeMsgIds }
          )
          .catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
      }
    }
  );
}
