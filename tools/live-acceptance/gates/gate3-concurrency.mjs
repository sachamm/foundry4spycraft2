/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 3: Concurrency, Stationary-Pointer Invalidation & Recovery (#834).
 *
 * Drives REAL live Foundry v14 play paths (real sheets, dialogs, chat cards,
 * buttons, tokens, Regions, and combat turns), asserting exact documents,
 * receipts, rolls, resource balances, and recipient-visible payloads before
 * interruption and after recovery. Any scenario that genuinely cannot be driven
 * from the UI is recorded as `not-tested` with its exact reason.
 */
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { addCheck } from "../lib/report.mjs";
import {
  clearForcedD20,
  closeOpenWindows,
  dismissWelcomeTourAndModals,
  expandSidebar,
  resetFixtureHealth,
  setForcedD20,
  unpauseGame,
  worldPointToScreen
} from "../session.mjs";

export const GATE3_EXPECTED_CHECK_IDS = Object.freeze([
  "g3-stationary-pointer-invalidation",
  "g3-aim-brace-invalidation-refund",
  "g3-penetrating-multihit-cover",
  "g3-large-target-strafe",
  "g3-feat-adjusted-fire-costs",
  "g3-movement-conversion",
  "g3-explosive-destination-invalidation",
  "g3-opposed-maneuver-displacement",
  "g3-two-gc-concurrent-races",
  "g3-simultaneous-owner-responses",
  "g3-repeated-clicks-idempotency",
  "g3-lead-disconnect-mid-write",
  "g3-mob-reload-checkpoints",
  "g3-stale-linked-token-drift",
  "g3-stale-shift-click",
  "g3-suppressive-fire-crossing-expiry",
  "g3-reverse-order-conflicting-undo",
  "g3-blast-reload-and-moved-undo-stun-pass",
  "g3-blast-reload-and-moved-undo-stun-fail"
]);

async function runCheckWithSweep(report, only, meta, fn, getSweepPage, onAfterCheck = null) {
  if (!matchesOnlyFilter(meta.id, only)) return null;
  const started = Date.now();
  const sweepPageBefore = getSweepPage?.();
  const beforeMsgIds =
    sweepPageBefore && !sweepPageBefore.isClosed?.()
      ? await sweepPageBefore.evaluate(() => [...(globalThis.game?.messages?.keys?.() ?? [])]).catch(() => null)
      : null;
  let status = "fail";
  let reason = "";
  let evidence;
  let screenshot = null;
  try {
    const result = await fn();
    status = result.status;
    reason = result.reason ?? "";
    evidence = result.evidence ?? null;
    screenshot = result.screenshot ?? null;
  } catch (err) {
    status = "fail";
    reason = `Unhandled error: ${err?.message ?? String(err)}`;
    evidence = { stack: String(err?.stack ?? "") };
  } finally {
    const sweepPageAfter = getSweepPage?.();
    if (Array.isArray(beforeMsgIds) && sweepPageAfter && !sweepPageAfter.isClosed?.()) {
      await sweepPageAfter
        .evaluate(async prevIds => {
          const prevSet = new Set(prevIds);
          const toDelete = [...(globalThis.game?.messages ?? [])].filter(m => !prevSet.has(m.id)).map(m => m.id);
          if (toDelete.length) await globalThis.ChatMessage.deleteDocuments(toDelete);
        }, beforeMsgIds)
        .catch(() => {});
    }
    if (status !== "not-tested" && typeof onAfterCheck === "function") {
      try {
        await onAfterCheck();
      } catch (resetErr) {
        const resetMsg = `resetFixtureHealth failed: ${resetErr?.message ?? String(resetErr)}`;
        status = "fail";
        reason = reason ? `${reason}; ${resetMsg}` : resetMsg;
      }
    }
  }
  const entry = addCheck(report, {
    gate: 3,
    id: meta.id,
    title: meta.title,
    status,
    reason,
    evidence,
    screenshot,
    durationMs: Date.now() - started
  });
  console.log(`  [Gate 3] ${meta.id}: ${entry.status}`);
  return entry;
}

async function detectLeadPair(gc1, gc2) {
  const [l1, l2] = await Promise.all([
    gc1.page.evaluate(async () => {
      const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
      return { name: globalThis.game.user.name, userId: globalThis.game.user.id, isLead: isLeadGM() };
    }),
    gc2.page.evaluate(async () => {
      const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
      return { name: globalThis.game.user.name, userId: globalThis.game.user.id, isLead: isLeadGM() };
    })
  ]);
  if (l2.isLead && !l1.isLead) {
    return { lead: gc2, standby: gc1, leadMeta: l2, standbyMeta: l1 };
  }
  return { lead: gc1, standby: gc2, leadMeta: l1, standbyMeta: l2 };
}

/**
 * Helper: roll a real attack from `attackerId` with `weaponId` targeting `targetTokenId`,
 * optionally choosing fire action / volleys / situationalModifier in the real attack dialog, and return the posted message id.
 */
async function rollRealAttack(
  page,
  { attackerId, weaponId, targetTokenId, fireAction = null, volleys = null, situationalModifier = null }
) {
  return page.evaluate(
    async ({ aId, wId, tId, fAction, vols, sitMod }) => {
      const g = globalThis.game;
      const attacker = g.actors.get(aId);
      const weapon = wId
        ? attacker?.items?.get(wId)
        : (attacker?.items?.find(i => i.type === "weapon" && i.system?.equipped) ??
          attacker?.items?.find(i => i.type === "weapon"));
      const scene = g.scenes.active;
      const targetDoc = tId ? scene?.tokens?.get(tId) : null;
      const targetPlaceable = tId ? globalThis.canvas?.tokens?.placeables?.find(t => t.id === tId) : null;
      if (targetPlaceable) targetPlaceable.setTarget(true, { user: g.user, releaseOthers: true });
      if (!attacker || !weapon) return { msgId: null, reason: "Missing attacker or weapon" };

      const before = new Set([...g.messages.keys()]);
      const needsDialog = Boolean(fAction || vols != null || sitMod != null);
      void attacker.rollAttack(weapon, {
        ...(needsDialog ? { askContext: true } : {}),
        target: targetDoc?.uuid ?? null,
        targetActorUuid: targetDoc?.actor?.uuid ?? null
      });

      let msg = null;
      let submitted = false;
      let fireOptions = [];
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 150));
        if (!submitted) {
          const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
          if (dlg) {
            if (targetDoc) {
              const targetSel = dlg.querySelector('select[name="targetActorUuid"], select[name="target"]');
              if (targetSel) {
                const opt = [...targetSel.options].find(
                  o => o.value === targetDoc.actor?.uuid || o.value === targetDoc.uuid
                );
                if (opt) {
                  targetSel.value = opt.value;
                  targetSel.dispatchEvent(new Event("change", { bubbles: true }));
                }
              }
            }
            if (fAction) {
              const fireSel = dlg.querySelector('select[name="fireAction"]');
              if (fireSel) {
                fireOptions = [...fireSel.options].map(o => o.value);
                const opt =
                  [...fireSel.options].find(o => o.value === fAction) ??
                  [...fireSel.options].find(o => new RegExp(fAction, "i").test(o.textContent));
                if (opt) {
                  fireSel.value = opt.value;
                  fireSel.dispatchEvent(new Event("change", { bubbles: true }));
                }
              }
            }
            if (vols != null) {
              const volInput = dlg.querySelector(
                'input[name="fireCount"], input[name="volleys"], select[name="volleys"]'
              );
              if (volInput) {
                volInput.value = String(vols);
                volInput.dispatchEvent(new Event("input", { bubbles: true }));
                volInput.dispatchEvent(new Event("change", { bubbles: true }));
              }
            }
            if (sitMod != null) {
              const modInput = dlg.querySelector('input[name="situationalModifier"]');
              if (modInput) {
                modInput.value = String(sitMod);
                modInput.dispatchEvent(new Event("input", { bubbles: true }));
                modInput.dispatchEvent(new Event("change", { bubbles: true }));
              }
            }
            const btn = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
            if (btn) {
              btn.click();
              submitted = true;
            }
          }
        }
        msg = [...g.messages.values()]
          .reverse()
          .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
        if (msg) break;
      }
      return { msgId: msg?.id ?? null, submitted, fireOptions };
    },
    {
      aId: attackerId,
      wId: weaponId,
      tId: targetTokenId,
      fAction: fireAction,
      vols: volleys,
      sitMod: situationalModifier
    }
  );
}

export async function runGate3ConcurrencyChecks({
  browser: _browser,
  baseUrl: _baseUrl,
  gcClient,
  gc2Client,
  player1Client,
  player2Client,
  fixtures,
  report,
  only
}) {
  let gc1 = gcClient;
  let gc2 = gc2Client;
  const p1Page = player1Client.page;
  const p2Page = player2Client.page;

  await dismissWelcomeTourAndModals(gc1.page);
  await dismissWelcomeTourAndModals(gc2.page);
  await dismissWelcomeTourAndModals(p1Page);
  await dismissWelcomeTourAndModals(p2Page);
  await unpauseGame(gc1.page);
  await resetFixtureHealth(gc1.page, fixtures);
  await expandSidebar(gc1.page, "chat");
  await expandSidebar(gc2.page, "chat");

  const { lead } = await detectLeadPair(gc1, gc2);
  const getLiveGcPage = () => (!lead?.page?.isClosed?.() ? lead.page : !gc1?.page?.isClosed?.() ? gc1.page : gc2?.page);
  const runCheck = (rep, onlyFilter, meta, fn) =>
    runCheckWithSweep(rep, onlyFilter, meta, fn, getLiveGcPage, async () => {
      const p = getLiveGcPage();
      if (p && !p.isClosed?.()) {
        await resetFixtureHealth(p, fixtures, { extraPages: [p1Page, p2Page, gc2.page].filter(Boolean) });
      }
    });

  // 1. Stationary-pointer visibility & Region invalidation
  await runCheck(
    report,
    only,
    {
      id: "g3-stationary-pointer-invalidation",
      title: "Stationary-pointer Region & visibility cache invalidates live on behavior mutation"
    },
    async () => {
      let tempRegionId = null;
      try {
        const setup = await lead.page.evaluate(async fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const [reg] = await scene.createEmbeddedDocuments("Region", [
            {
              name: "Gate 3 Stationary Region",
              visibility: globalThis.CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
              elevation: { bottom: 0, top: 20 },
              shapes: [{ type: "rectangle", x: 550, y: 550, width: 200, height: 200 }]
            }
          ]);
          const [beh] = await reg.createEmbeddedDocuments("RegionBehavior", [
            {
              type: "spycraft2.tacticalZone",
              name: "Gate 3 Tactical Cover",
              system: {
                cover: "quarter",
                coverMode: "occupant",
                obscurant: "smoke",
                obscurantDensity: "light",
                concealed: false
              }
            }
          ]);
          return { regionId: reg?.id ?? null, behaviorId: beh?.id ?? null };
        }, fixtures);
        tempRegionId = setup.regionId;
        await lead.page.waitForTimeout(450);

        const readEnv = () =>
          lead.page.evaluate(async fx => {
            const { getCachedPointEnvironment, getTacticalEnvironmentRevision, tacticalBehaviorsOf } =
              await import("/systems/spycraft2/module/data/region-tactical.mjs");
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const pt = { x: 650, y: 650 };
            const env = getCachedPointEnvironment({
              scene,
              regions: [...scene.regions],
              pointPx: pt,
              elevation: 0,
              viewerIsGM: false
            });
            const reg = [...scene.regions].find(r => r.name === "Gate 3 Stationary Region");
            const visibleBehaviors = reg ? tacticalBehaviorsOf(reg, { viewerIsGM: false }).length : 0;
            const rev = getTacticalEnvironmentRevision(scene.id);
            return { env, visibleBehaviors, rev, hasRegion: Boolean(reg) };
          }, fixtures);

        const before = await readEnv();

        await lead.page.evaluate(
          async ({ fx, rId, bId }) => {
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const reg = scene.regions.get(rId);
            const beh = reg?.behaviors?.get(bId);
            await beh?.update({ "system.obscurantDensity": "heavy", "system.cover": "threeQuarters" });
          },
          { fx: fixtures, rId: setup.regionId, bId: setup.behaviorId }
        );
        await lead.page.waitForTimeout(350);
        const afterMutate = await readEnv();

        await lead.page.evaluate(
          async ({ fx, rId, bId }) => {
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const reg = scene.regions.get(rId);
            const beh = reg?.behaviors?.get(bId);
            await beh?.update({ "system.concealed": true });
          },
          { fx: fixtures, rId: setup.regionId, bId: setup.behaviorId }
        );
        await lead.page.waitForTimeout(350);
        const afterConceal = await readEnv();

        const beforeSig = JSON.stringify(before.env);
        const mutateSig = JSON.stringify(afterMutate.env);
        const concealSig = JSON.stringify(afterConceal.env);
        const ok =
          before.hasRegion &&
          before.visibleBehaviors === 1 &&
          afterMutate.rev > before.rev &&
          beforeSig !== mutateSig &&
          afterConceal.visibleBehaviors === 0 &&
          afterConceal.rev > afterMutate.rev &&
          mutateSig !== concealSig;

        return {
          status: ok ? "pass" : "fail",
          reason: ok ? "" : "Stationary-pointer Region cache did not invalidate on behavior mutation or concealment.",
          evidence: { before, afterMutate, afterConceal }
        };
      } finally {
        if (tempRegionId) {
          await lead.page
            .evaluate(
              async ({ fx, rId }) =>
                globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Region", [rId]),
              { fx: fixtures, rId: tempRegionId }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 2. Aim/Brace invalidation & refund via real Play sheet UI -> Undo -> reload
  await runCheck(
    report,
    only,
    {
      id: "g3-aim-brace-invalidation-refund",
      title: "Real Aim & Brace (via sheet action) refund via action pip and invalidate across displacement + reload"
    },
    async () => {
      let tempAimWeaponId = null;
      let origTurn = null;
      let origMovePos = null;
      let origAtkPos = null;
      try {
        await closeOpenWindows(lead.page);
        const prep = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const prevTurn = combat?.turn ?? null;
          const actor = g.actors.get(fx.p1SampleId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtPlaceable = globalThis.canvas.tokens.placeables.find(t => t.id === tgtTok?.id);
          if (tgtPlaceable) tgtPlaceable.setTarget(true, { user: g.user, releaseOthers: true });

          let createdWeaponId = null;
          const existingRanged = actor.items.find(
            i => i.type === "weapon" && i.system?.equipped && Number(i.system?.range) > 0
          );
          let weaponId = existingRanged?.id ?? null;
          if (!weaponId) {
            const pack = g.packs.get("spycraft2.weapons");
            const idx = await pack.getIndex({ fields: ["name"] });
            const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
            if (entry) {
              const wObj = (await pack.getDocument(entry._id)).toObject();
              delete wObj._id;
              wObj.system.equipped = true;
              wObj.system.carried = true;
              const [w] = await actor.createEmbeddedDocuments("Item", [wObj]);
              createdWeaponId = w.id;
              weaponId = w.id;
            }
          }

          const idx = combat.turns.findIndex(c => c.actorId === actor.id);
          if (idx >= 0) await combat.update({ turn: idx });
          const combatant = combat.turns[idx];
          if (combatant?.getFlag?.("spycraft2", "actions")) await combatant.unsetFlag("spycraft2", "actions");
          if (actor.getFlag("spycraft2", "aim")) await actor.unsetFlag("spycraft2", "aim");
          if (actor.getFlag("spycraft2", "brace")) await actor.unsetFlag("spycraft2", "brace");

          await actor.sheet.render({ force: true });
          const actionsBefore = Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0);
          return {
            actorId: actor.id,
            weaponId,
            combatantId: combatant?.id ?? null,
            prevTurn,
            actionsBefore,
            atkOrigin: atkTok ? { id: atkTok.id, x: atkTok.x, y: atkTok.y, elevation: atkTok.elevation ?? 0 } : null,
            tgtOrigin: tgtTok ? { id: tgtTok.id, x: tgtTok.x, y: tgtTok.y, elevation: tgtTok.elevation ?? 0 } : null,
            createdWeaponId,
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        tempAimWeaponId = prep.createdWeaponId ?? null;
        origTurn = prep.prevTurn ?? null;
        origAtkPos = prep.atkOrigin ?? null;
        origMovePos = prep.tgtOrigin ?? null;
        await lead.page.waitForTimeout(550);

        const clickAim = async () => {
          const aimBtn = lead.page.locator('.spycraft2.sheet.agent [data-action="takeAim"]').first();
          if ((await aimBtn.count()) === 0)
            return { ok: false, reason: "Missing [data-action='takeAim'] on Play sheet." };
          await aimBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(500);
          const openDlg = lead.page.locator("dialog[open]").last();
          if ((await openDlg.count()) > 0) {
            const aimDlgBtn = openDlg.locator('footer button[type="submit"], footer button.sc2-primary-action').first();
            if ((await aimDlgBtn.count()) === 0) {
              return { ok: false, reason: "Aim dialog opened without a submit button." };
            }
            await aimDlgBtn.click({ timeout: 5000 });
            await openDlg.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
            if ((await openDlg.count()) > 0) {
              return { ok: false, reason: "Aim dialog did not close after submit." };
            }
            await lead.page.waitForTimeout(400);
            return { ok: true, dialogOpenedAndSubmitted: true };
          }
          return { ok: true, dialogOpenedAndSubmitted: false };
        };

        // --- Part A: Aim -> action-pip refund (toggleHalfAction) -> re-Aim -> target displacement (> 5 ft.) + reload invalidation ---
        const aimClick1 = await clickAim();
        if (!aimClick1.ok) {
          return { status: "fail", reason: `Precondition not observed: ${aimClick1.reason}`, evidence: prep };
        }
        const afterAim1 = await lead.page.evaluate(
          ({ fx, cId }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const combatant = g.combats.get(fx.combatId)?.combatants.get(cId);
            return {
              hasAimFlag: Boolean(actor.getFlag("spycraft2", "aim")),
              actionsUsed: Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0)
            };
          },
          { fx: fixtures, cId: prep.combatantId }
        );
        if (!afterAim1.hasAimFlag || afterAim1.actionsUsed !== prep.actionsBefore + 1) {
          return {
            status: "fail",
            reason: `Precondition not observed: Aim did not set flag and spend half-action (${JSON.stringify(afterAim1)}).`,
            evidence: { prep, afterAim1 }
          };
        }

        // Refund the spent half-action pip on the real Play sheet -> must refund action AND clear Aim via aimAfterActionRefund.
        const aimPipBtn = lead.page
          .locator('.spycraft2.sheet.agent [data-action="toggleHalfAction"][data-index="0"]')
          .first();
        if ((await aimPipBtn.count()) === 0) {
          return {
            status: "fail",
            reason:
              "Precondition not observed: [data-action='toggleHalfAction'][data-index='0'] missing on Play sheet.",
            evidence: afterAim1
          };
        }
        await aimPipBtn.click({ timeout: 5000 });
        await lead.page
          .waitForFunction(
            ({ fx, cId, expected }) => {
              const g = globalThis.game;
              const actor = g?.actors?.get(fx.p1SampleId);
              const combatant = g?.combats?.get(fx.combatId)?.combatants.get(cId);
              const used = Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0);
              return used === expected && actor?.getFlag("spycraft2", "aim") == null;
            },
            { fx: fixtures, cId: prep.combatantId, expected: prep.actionsBefore },
            { timeout: 6000 }
          )
          .catch(() => {});
        const afterAimRefund = await lead.page.evaluate(
          ({ fx, cId }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const combatant = g.combats.get(fx.combatId)?.combatants.get(cId);
            return {
              aimFlag: actor.getFlag("spycraft2", "aim") ?? null,
              actionsUsed: Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0)
            };
          },
          { fx: fixtures, cId: prep.combatantId }
        );
        if (afterAimRefund.aimFlag !== null || afterAimRefund.actionsUsed !== prep.actionsBefore) {
          return {
            status: "fail",
            reason: `Aim action-pip refund did not clear aim flag & refund half-action (${JSON.stringify(afterAimRefund)}).`,
            evidence: { prep, afterAim1, afterAimRefund }
          };
        }

        // Re-Aim -> verify Aim flag & half-action set -> displace target > 5 ft. -> reload -> verify Aim cleared
        const aimClick2 = await clickAim();
        if (!aimClick2.ok) {
          return { status: "fail", reason: `Precondition not observed on re-Aim: ${aimClick2.reason}` };
        }
        const afterAim2 = await lead.page.evaluate(
          ({ fx, cId }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const combatant = g.combats.get(fx.combatId)?.combatants.get(cId);
            return {
              hasAimFlag: Boolean(actor.getFlag("spycraft2", "aim")),
              actionsUsed: Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0)
            };
          },
          { fx: fixtures, cId: prep.combatantId }
        );
        if (!afterAim2.hasAimFlag || afterAim2.actionsUsed !== prep.actionsBefore + 1) {
          return {
            status: "fail",
            reason: `Precondition not observed: second Aim did not set flag and spend half-action before target move (${JSON.stringify(afterAim2)}).`,
            evidence: { prep, afterAim1, afterAimRefund, afterAim2 }
          };
        }
        await closeOpenWindows(lead.page);
        await lead.page.evaluate(
          async ({ fx, pos }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(pos.id);
            if (tok) await tok.update({ x: pos.x + 200, y: pos.y }, { animate: false });
          },
          { fx: fixtures, pos: origMovePos }
        );
        await lead.page.waitForTimeout(600);
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");
        await lead.page
          .waitForFunction(
            fx => globalThis.game?.actors?.get(fx.p1SampleId)?.getFlag("spycraft2", "aim") == null,
            fixtures,
            { timeout: 6000 }
          )
          .catch(() => {});
        const aimAfterReload = await lead.page.evaluate(
          fx => globalThis.game.actors.get(fx.p1SampleId)?.getFlag("spycraft2", "aim") ?? null,
          fixtures
        );
        // Restore target token before Brace part
        await lead.page.evaluate(
          async ({ fx, pos }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(pos.id);
            if (tok)
              await tok.update({ x: pos.x, y: pos.y, elevation: pos.elevation }, { animate: false, teleport: true });
          },
          { fx: fixtures, pos: origMovePos }
        );

        // --- Part B: Brace (via actor.sheet.options.actions.takeBrace, surface=true) -> action-pip refund -> displacement + reload ---
        const invokeBrace = async () =>
          lead.page.evaluate(
            async ({ fx, wId, cId }) => {
              const g = globalThis.game;
              const actor = g.actors.get(fx.p1SampleId);
              const combatant = g.combats.get(fx.combatId)?.combatants.get(cId);
              if (combatant?.getFlag?.("spycraft2", "actions")) await combatant.unsetFlag("spycraft2", "actions");
              const actionsBefore = Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0);
              await actor.sheet.render({ force: true });
              const btn = document.createElement("button");
              btn.dataset.itemId = wId ?? "";
              btn.dataset.surface = "true";
              await actor.sheet.options.actions.takeBrace.call(actor.sheet, new Event("click"), btn);
              await actor.sheet.render({ force: true });
              return {
                braceInvokedViaSheetAction: true,
                actionsBefore,
                actionsUsed: Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0),
                hasBraceFlag: Boolean(actor.getFlag("spycraft2", "brace"))
              };
            },
            { fx: fixtures, wId: prep.weaponId, cId: prep.combatantId }
          );

        const afterBrace1 = await invokeBrace();
        if (!afterBrace1.hasBraceFlag || afterBrace1.actionsUsed !== afterBrace1.actionsBefore + 1) {
          return {
            status: "fail",
            reason: `Precondition not observed: Brace did not set flag and spend half-action (${JSON.stringify(afterBrace1)}).`,
            evidence: { afterAim1, afterAimRefund, aimAfterReload, afterBrace1 }
          };
        }
        await lead.page.waitForTimeout(350);
        const bracePipBtn = lead.page
          .locator('.spycraft2.sheet.agent [data-action="toggleHalfAction"][data-index="0"]')
          .first();
        if ((await bracePipBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: [data-action='toggleHalfAction'][data-index='0'] missing after Brace.",
            evidence: afterBrace1
          };
        }
        await bracePipBtn.click({ timeout: 5000 });
        await lead.page
          .waitForFunction(
            ({ fx, cId, expected }) => {
              const g = globalThis.game;
              const actor = g?.actors?.get(fx.p1SampleId);
              const combatant = g?.combats?.get(fx.combatId)?.combatants.get(cId);
              const used = Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0);
              return used === expected && actor?.getFlag("spycraft2", "brace") == null;
            },
            { fx: fixtures, cId: prep.combatantId, expected: afterBrace1.actionsBefore },
            { timeout: 6000 }
          )
          .catch(() => {});
        const afterBraceRefund = await lead.page.evaluate(
          ({ fx, cId }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const combatant = g.combats.get(fx.combatId)?.combatants.get(cId);
            return {
              braceFlag: actor.getFlag("spycraft2", "brace") ?? null,
              actionsUsed: Number(combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0)
            };
          },
          { fx: fixtures, cId: prep.combatantId }
        );
        if (afterBraceRefund.braceFlag !== null || afterBraceRefund.actionsUsed !== afterBrace1.actionsBefore) {
          return {
            status: "fail",
            reason: `Brace action-pip refund did not clear brace flag & refund half-action (${JSON.stringify(afterBraceRefund)}).`,
            evidence: { afterBrace1, afterBraceRefund }
          };
        }

        // Re-Brace -> verify Brace flag & half-action set -> move attacker > 5 ft. -> reload -> verify Brace cleared
        const afterBrace2 = await invokeBrace();
        if (!afterBrace2.hasBraceFlag || afterBrace2.actionsUsed !== afterBrace2.actionsBefore + 1) {
          return {
            status: "fail",
            reason: `Precondition not observed: second Brace did not set flag and spend half-action before attacker move (${JSON.stringify(afterBrace2)}).`,
            evidence: { afterBrace1, afterBraceRefund, afterBrace2 }
          };
        }
        await closeOpenWindows(lead.page);
        await lead.page.evaluate(
          async ({ fx, pos }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(pos.id);
            if (tok) await tok.update({ x: pos.x + 200, y: pos.y }, { animate: false });
          },
          { fx: fixtures, pos: origAtkPos }
        );
        await lead.page.waitForTimeout(600);
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");
        await lead.page
          .waitForFunction(
            fx => globalThis.game?.actors?.get(fx.p1SampleId)?.getFlag("spycraft2", "brace") == null,
            fixtures,
            { timeout: 6000 }
          )
          .catch(() => {});
        const braceAfterReload = await lead.page.evaluate(
          fx => globalThis.game.actors.get(fx.p1SampleId)?.getFlag("spycraft2", "brace") ?? null,
          fixtures
        );

        const ok = aimAfterReload === null && braceAfterReload === null;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Displacement + reload did not clear Aim/Brace (aimAfterReload=${Boolean(aimAfterReload)}, braceAfterReload=${Boolean(braceAfterReload)}).`,
          evidence: { afterAim1, afterAimRefund, aimAfterReload, afterBrace1, afterBraceRefund, braceAfterReload }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, turn, tgtPos, atkPos }) => {
              const g = globalThis.game;
              const actor = g.actors.get(fx.p1SampleId);
              if (actor?.getFlag("spycraft2", "aim")) await actor.unsetFlag("spycraft2", "aim").catch(() => {});
              if (actor?.getFlag("spycraft2", "brace")) await actor.unsetFlag("spycraft2", "brace").catch(() => {});
              if (wId) await actor?.deleteEmbeddedDocuments("Item", [wId]).catch(() => {});
              const scene = g.scenes.get(fx.scenes.tactical);
              if (tgtPos) {
                await scene?.tokens
                  .get(tgtPos.id)
                  ?.update(
                    { x: tgtPos.x, y: tgtPos.y, elevation: tgtPos.elevation },
                    { animate: false, teleport: true }
                  );
              }
              if (atkPos) {
                await scene?.tokens
                  .get(atkPos.id)
                  ?.update(
                    { x: atkPos.x, y: atkPos.y, elevation: atkPos.elevation },
                    { animate: false, teleport: true }
                  );
              }
              const combat = g.combats.get(fx.combatId);
              if (combat && Number.isInteger(turn)) await combat.update({ turn });
            },
            { fx: fixtures, wId: tempAimWeaponId, turn: origTurn, tgtPos: origMovePos, atkPos: origAtkPos }
          )
          .catch(() => {});
      }
    }
  );

  await runCheck(
    report,
    only,
    { id: "g3-penetrating-multihit-cover", title: "Penetrating multi-hit attack through cover (Part 2)" },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );

  // 4. Large-target Strafe: real 2x2 Large token + keyboard square picker across two squares + Resolve verification
  await runCheck(
    report,
    only,
    {
      id: "g3-large-target-strafe",
      title:
        "Large-target (2x2) Strafe drives keyboard square picker, records Large target on both squares, and resolves"
    },
    async () => {
      let largeTokId = null;
      let tempWeaponId = null;
      let strafeMsgId = null;
      try {
        await closeOpenWindows(lead.page);
        await setForcedD20(lead.page, 16);
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.layoutStressAgentId);
          if (!attacker || !atkTok) return { ok: false, reason: "Missing layoutStressAgent token." };
          const [large] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: fx.npcs.ungradedStandard,
              actorLink: false,
              name: "Gate 3 Large Target (2x2)",
              x: atkTok.x + 200,
              y: atkTok.y,
              width: 2,
              height: 2,
              elevation: 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }
          ]);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry) return { ok: false, largeTokId: large.id, reason: "Steyr AUG not found." };
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          return {
            ok: true,
            largeTokId: large.id,
            weaponId: w.id,
            sq1: { x: large.x + 50, y: large.y + 50 },
            sq2: { x: large.x + 50, y: large.y + 150 },
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        largeTokId = setup.largeTokId ?? null;
        tempWeaponId = setup.weaponId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };

        // Pan canvas to sq1 BEFORE opening the dialog so pickSquares receives clean pointer events without an intervening pan!
        const p1 = await worldPointToScreen(lead.page, setup.sq1.x, setup.sq1.y, { pan: true });
        const p2 = await worldPointToScreen(lead.page, setup.sq2.x, setup.sq2.y, { pan: false });

        // Start real Strafe attack dialog (2 squares) and submit so pickSquares activates on the canvas
        await lead.page.evaluate(
          async ({ fx, wId }) => {
            const g = globalThis.game;
            const attacker = g.actors.get(fx.layoutStressAgentId);
            const w = attacker.items.get(wId);
            globalThis.__strafeOutcome = null;
            attacker
              .rollAttack(w, { askContext: true })
              .then(res => {
                globalThis.__strafeOutcome = { ok: true, id: res?.id ?? null };
              })
              .catch(err => {
                globalThis.__strafeOutcome = { ok: false, err: err?.message ?? String(err) };
              });
            for (let i = 0; i < 25; i++) {
              await new Promise(r => setTimeout(r, 120));
              const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
              if (dlg) {
                const unified = dlg.querySelector('select[data-sc2-unified-action="true"]');
                if (unified) {
                  unified.value = "fire:strafe";
                  unified.dispatchEvent(new Event("change", { bubbles: true }));
                }
                const fireSel = dlg.querySelector('select[name="fireAction"]');
                if (fireSel) {
                  fireSel.disabled = false;
                  fireSel.value = "strafe";
                  fireSel.dispatchEvent(new Event("change", { bubbles: true }));
                }
                const cnt = dlg.querySelector('input[name="fireCount"]');
                if (cnt) {
                  cnt.value = "2";
                  cnt.dispatchEvent(new Event("input", { bubbles: true }));
                  cnt.dispatchEvent(new Event("change", { bubbles: true }));
                }
                const btn = dlg.querySelector(
                  'footer button[data-action="ok"], footer button[data-action="roll"], footer button.sc2-primary-action, footer button[type="submit"]:not([data-action="cancel"])'
                );
                if (btn) {
                  btn.click();
                  break;
                }
              }
            }
          },
          { fx: fixtures, wId: tempWeaponId }
        );
        // Wait for the attack dialog to finish closing/minimizing so it never intercepts pointerdown on CANVAS#board!
        await lead.page
          .locator("dialog[open], dialog.minimizing")
          .first()
          .waitFor({ state: "detached", timeout: 4000 })
          .catch(() => {});
        await lead.page.waitForTimeout(300);

        // Drive pickSquares with real Playwright keyboard input (ArrowRight x2 -> Space -> ArrowDown -> Space -> Enter)
        // across the 2x2 Large token's two perpendicular squares.
        await lead.page.bringToFront();
        await lead.page.keyboard.press("ArrowRight");
        await lead.page.keyboard.press("ArrowRight");
        await lead.page.keyboard.press("Space");
        await lead.page.keyboard.press("ArrowDown");
        await lead.page.keyboard.press("Space");
        await lead.page.keyboard.press("Enter");
        await lead.page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
              );
            },
            setup.beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        await lead.page.waitForTimeout(300);

        const result = await lead.page.evaluate(
          async ({ prev, fx, wId, lId }) => {
            const { weaponShotsLeft } = await import("/systems/spycraft2/module/apps/ammunition-use.mjs");
            const g = globalThis.game;
            const s = new Set(prev);
            const msg = [...g.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
            const w = g.actors.get(fx.layoutStressAgentId)?.items.get(wId);
            const largeTok = g.scenes.get(fx.scenes.tactical)?.tokens.get(lId);
            const ammoAfter = Number(weaponShotsLeft(w) ?? 0);
            const chain = msg?.flags?.spycraft2?.attackContext?.strafeChain ?? [];
            return {
              msgId: msg?.id ?? null,
              largeTokUuid: largeTok?.uuid ?? null,
              fireAction: msg?.flags?.spycraft2?.attackContext?.fireAction ?? null,
              strafeChain: chain.map(c => ({ offset: c.offset, targets: [...(c.targets ?? [])] })),
              bothSquaresHitLarge:
                chain.length === 2 &&
                Boolean(largeTok?.uuid) &&
                chain.every(c => Array.isArray(c.targets) && c.targets.includes(largeTok.uuid)),
              ammoAfter,
              shotsSpent: 30 - ammoAfter,
              strafeOutcome: globalThis.__strafeOutcome ?? null
            };
          },
          { prev: setup.beforeIds, fx: fixtures, wId: tempWeaponId, lId: largeTokId }
        );
        strafeMsgId = result.msgId;

        // Resolve the Strafe card through its real "Count the shots that hit" button -> "Strafe cover" -> "Strafe damage" dialogs
        let resolution = { buttonFound: false, resolved: false, hits: [], hitTargetMatchesLarge: false };
        if (strafeMsgId && result.bothSquaresHitLarge) {
          const resolveBtn = lead.page
            .locator(`.chat-message[data-message-id="${strafeMsgId}"] button`)
            .filter({ hasText: /Count the shots that hit/i })
            .first();
          if ((await resolveBtn.count()) > 0) {
            resolution.buttonFound = true;
            await resolveBtn.click({ timeout: 5000 });
            for (let step = 0; step < 5; step++) {
              await lead.page.waitForTimeout(550);
              const clicked = await lead.page.evaluate(() => {
                const dlgs = [...document.querySelectorAll("dialog[open]")].filter(
                  d => !d.classList.contains("closing") && d.offsetParent !== null
                );
                const dlg = dlgs.at(-1);
                const btn = dlg?.querySelector(
                  'footer button[type="submit"], footer button[data-action="ok"], footer button.sc2-primary-action'
                );
                if (!btn) return false;
                btn.click();
                return true;
              });
              if (!clicked) break;
            }
            await lead.page.waitForTimeout(500);
            resolution = await lead.page.evaluate(
              ({ mId, lUuid }) => {
                const msg = globalThis.game.messages.get(mId);
                const sr = msg?.flags?.spycraft2?.strafeResult ?? null;
                const hits = Array.isArray(sr?.hits) ? sr.hits : [];
                return {
                  buttonFound: true,
                  resolved: Boolean(sr),
                  hits,
                  hitTargetMatchesLarge:
                    hits.length === 2 && Boolean(lUuid) && hits.every(h => h.targetTokenUuid === lUuid)
                };
              },
              { mId: strafeMsgId, lUuid: result.largeTokUuid }
            );
          }
        }

        // 2-square Strafe without Rock and Roll spends exactly 6 shots, records the 2x2 Large token on BOTH squares, and resolves both hits against it.
        const ok =
          Boolean(strafeMsgId) &&
          result.fireAction?.action === "strafe" &&
          result.fireAction?.shots === 6 &&
          result.shotsSpent === 6 &&
          result.bothSquaresHitLarge &&
          resolution.resolved &&
          resolution.hitTargetMatchesLarge;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Keyboard square picker Strafe across 2x2 token failed (msgId=${strafeMsgId}, action=${result.fireAction?.action}, recordedShots=${result.fireAction?.shots}, shotsSpent=${result.shotsSpent}, bothSquaresHitLarge=${result.bothSquaresHitLarge}, resolved=${resolution.resolved}, hitTargetMatchesLarge=${resolution.hitTargetMatchesLarge}).`,
          evidence: { setup, p1, p2, result, resolution }
        };
      } finally {
        await clearForcedD20(lead.page).catch(() => {});
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, lId, wId, mId }) => {
              if (mId)
                await globalThis.game.messages
                  .get(mId)
                  ?.delete?.()
                  .catch(() => {});
              if (lId) await globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [lId]);
              if (wId) await globalThis.game.actors.get(fx.layoutStressAgentId)?.deleteEmbeddedDocuments("Item", [wId]);
            },
            { fx: fixtures, lId: largeTokId, wId: tempWeaponId, mId: strafeMsgId }
          )
          .catch(() => {});
      }
    }
  );

  // 5. Feat-adjusted fire costs: real Autofire rolls WITHOUT vs WITH Rock and Roll, asserting weapon shots spent
  await runCheck(
    report,
    only,
    {
      id: "g3-feat-adjusted-fire-costs",
      title: "Real Autofire rolls without vs with Rock and Roll deduct exact feat-adjusted shots on the weapon"
    },
    async () => {
      let tempWeaponId = null;
      let tempFeatId = null;
      let origRifleProf = null;
      const createdMsgIds = [];
      try {
        const setup = await lead.page.evaluate(async fx => {
          const { weaponShotsLeft } = await import("/systems/spycraft2/module/apps/ammunition-use.mjs");
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          const wPack = g.packs.get("spycraft2.weapons");
          const wIdx = await wPack.getIndex({ fields: ["name", "system.damage", "system.ammo"] });
          const autoEntry =
            [...wIdx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name)) ??
            [...wIdx].find(e => /Steyr AUG|MP5|AK-47/i.test(e.name)) ??
            [...wIdx].find(e => /smg|carbine|rifle/i.test(e.name) && String(e.system?.damage ?? "").includes("d"));
          if (!autoEntry || !tgtTok) return { ok: false, reason: "Missing autofire weapon or target token." };
          const wObj = (await wPack.getDocument(autoEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const initialLoaded = Number(weaponShotsLeft(w) ?? 20);
          return {
            ok: true,
            weaponId: w.id,
            weaponName: w.name,
            ammoBefore: initialLoaded,
            targetTokId: tgtTok.id
          };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };

        // Pass 1: Autofire (3 volleys) WITHOUT Rock and Roll
        const r1 = await rollRealAttack(lead.page, {
          attackerId: fixtures.layoutStressAgentId,
          weaponId: tempWeaponId,
          targetTokenId: setup.targetTokId,
          fireAction: "autofire",
          volleys: 3
        });
        if (r1.msgId) createdMsgIds.push(r1.msgId);
        await lead.page.waitForTimeout(450);

        const pass1 = await lead.page.evaluate(
          async ({ fx, wId, mId }) => {
            const { weaponShotsLeft } = await import("/systems/spycraft2/module/apps/ammunition-use.mjs");
            const w = globalThis.game.actors.get(fx.layoutStressAgentId)?.items.get(wId);
            const msg = mId ? globalThis.game.messages.get(mId) : null;
            return {
              ammoAfter: Number(weaponShotsLeft(w) ?? 0),
              shotsRecorded: Number(
                msg?.flags?.spycraft2?.shotsFired ?? msg?.flags?.spycraft2?.attackContext?.fireAction?.shots ?? 0
              ),
              fireAction: msg?.flags?.spycraft2?.attackContext?.fireAction ?? null
            };
          },
          { fx: fixtures, wId: tempWeaponId, mId: r1.msgId }
        );

        // Add real Rifle proficiency prerequisite + Rock and Roll feat from spycraft2.feats & reset weapon loaded shots
        const addedFeat = await lead.page.evaluate(
          async ({ fx, wId, resetTo }) => {
            const { fireActionPlan } = await import("/systems/spycraft2/module/rules/combat-actions.mjs");
            const g = globalThis.game;
            const attacker = g.actors.get(fx.layoutStressAgentId);
            const origRifleProf = Boolean(attacker.system?.proficiencies?.rifle);
            if (!origRifleProf) await attacker.update({ "system.proficiencies.rifle": true });
            const fPack = g.packs.get("spycraft2.feats");
            const fIdx = await fPack.getIndex({ fields: ["name"] });
            const rockEntry = [...fIdx].find(e => /^rock and roll$/i.test(e.name));
            if (!rockEntry) return { ok: false, reason: "Rock and Roll feat not found in spycraft2.feats" };
            const fObj = (await fPack.getDocument(rockEntry._id)).toObject();
            delete fObj._id;
            fObj.system.granted = true;
            const [created] = await attacker.createEmbeddedDocuments("Item", [fObj]);
            await attacker.items.get(wId)?.update({ "system.shotsLoaded": resetTo });
            const activeFeats = [...(attacker.system?.activeFeatNames ?? [])];
            const hasRockInActive = activeFeats.includes("Rock and Roll");
            const directPlan = fireActionPlan(
              { firearm: true, modes: ["single", "burst", "auto"], shotsRemaining: resetTo, feats: activeFeats },
              { action: "autofire", count: 3 }
            );
            return {
              ok: true,
              origRifleProf,
              featId: created.id,
              featName: created.name,
              hasRockInActive,
              activeFeatsSample: activeFeats.filter(n => /rock|auto/i.test(n)),
              directPlanShots: directPlan?.shots ?? null
            };
          },
          { fx: fixtures, wId: tempWeaponId, resetTo: setup.ammoBefore }
        );
        tempFeatId = addedFeat.featId ?? null;
        origRifleProf = typeof addedFeat.origRifleProf === "boolean" ? addedFeat.origRifleProf : null;
        if (!addedFeat.ok) return { status: "fail", reason: addedFeat.reason, evidence: addedFeat };
        if (!addedFeat.hasRockInActive) {
          return {
            status: "fail",
            reason: `Precondition failed: "Rock and Roll" not in attacker.system.activeFeatNames after adding Rifle proficiency + feat.`,
            evidence: { setup, addedFeat }
          };
        }

        // Pass 2: Autofire (3 volleys) WITH Rock and Roll
        const r2 = await rollRealAttack(lead.page, {
          attackerId: fixtures.layoutStressAgentId,
          weaponId: tempWeaponId,
          targetTokenId: setup.targetTokId,
          fireAction: "autofire",
          volleys: 3
        });
        if (r2.msgId) createdMsgIds.push(r2.msgId);
        await lead.page.waitForTimeout(450);

        const pass2 = await lead.page.evaluate(
          async ({ fx, wId, mId }) => {
            const { weaponShotsLeft } = await import("/systems/spycraft2/module/apps/ammunition-use.mjs");
            const w = globalThis.game.actors.get(fx.layoutStressAgentId)?.items.get(wId);
            const msg = mId ? globalThis.game.messages.get(mId) : null;
            return {
              ammoAfter: Number(weaponShotsLeft(w) ?? 0),
              shotsRecorded: Number(
                msg?.flags?.spycraft2?.shotsFired ?? msg?.flags?.spycraft2?.attackContext?.fireAction?.shots ?? 0
              ),
              fireAction: msg?.flags?.spycraft2?.attackContext?.fireAction ?? null
            };
          },
          { fx: fixtures, wId: tempWeaponId, mId: r2.msgId }
        );

        const spent1 = setup.ammoBefore - pass1.ammoAfter;
        const spent2 = setup.ammoBefore - pass2.ammoAfter;
        // 3 Autofire volleys: 9 shots without Rock and Roll (3/volley), 6 shots with Rock and Roll (2/volley).
        const ok =
          Boolean(r1.msgId && r2.msgId) &&
          pass1.shotsRecorded === 9 &&
          spent1 === 9 &&
          pass2.shotsRecorded === 6 &&
          spent2 === 6;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Expected exact Autofire shot costs (without=9/spent=9, with=6/spent=6; got without=${pass1.shotsRecorded}/spent=${spent1}, with=${pass2.shotsRecorded}/spent=${spent2}).`,
          evidence: { setup, addedFeat, pass1, pass2, spent1, spent2 }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, fId, mIds, rifleProf }) => {
              const actor = globalThis.game.actors.get(fx.layoutStressAgentId);
              if (wId) await actor?.deleteEmbeddedDocuments("Item", [wId]);
              if (fId) await actor?.deleteEmbeddedDocuments("Item", [fId]);
              if (typeof rifleProf === "boolean") await actor?.update({ "system.proficiencies.rifle": rifleProf });
              for (const id of mIds) await globalThis.game.messages.get(id)?.delete?.();
            },
            { fx: fixtures, wId: tempWeaponId, fId: tempFeatId, mIds: createdMsgIds, rifleProf: origRifleProf }
          )
          .catch(() => {});
      }
    }
  );

  // 6. Movement conversion: real token move across diagonals & difficult terrain -> exact feet/actions -> Undo
  await runCheck(
    report,
    only,
    {
      id: "g3-movement-conversion",
      title:
        "Real token move across difficult terrain computes exact feet & action cost (normal+difficult and fixture hazard zone)"
    },
    async () => {
      let tempTerrainId = null;
      let origPos = null;
      let origRound = null;
      let origTurn = null;
      const moveUndoMsgIds = [];
      try {
        // Case 1: 1 normal diagonal + 1 difficult-terrain diagonal, every centre strictly outside/inside:
        //   - Start (100, 500) -> centre (150, 550): outside all Regions.
        //   - Temp difficult-terrain Region (x2): x=200..450, y=700..1000 (150px clear of fixture Regions x>=500).
        //   - Step 1 -> (200, 600), centre (250, 650): 50px above y=700 (normal terrain).
        //     1st diagonal (5/10/5 rule) = 5 ft physical, 1x = 5 ft charged.
        //   - Step 2 -> (300, 700), centre (350, 750): 50px strictly inside temp x2 Region.
        //     2nd diagonal (5/10/5 rule) = 10 ft physical, 2x difficult terrain = 20 ft charged.
        //   - Expected Case 1 total: 15 ft physical, 25 ft charged (5 + 20), exact +1 half action.
        const prep = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          if (!p1Tok || !combat) return { ok: false, reason: "Missing Player1 token or combat." };
          const prevRound = combat.round ?? 1;
          const prevTurn = combat.turn ?? 0;
          const idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          if (idx >= 0) await combat.update({ turn: idx });
          const comb = combat.combatants.find(c => c.tokenId === p1Tok.id);
          if (comb?.getFlag?.("spycraft2", "actions")) await comb.unsetFlag("spycraft2", "actions");
          const startPos = { x: p1Tok.x, y: p1Tok.y, elevation: p1Tok.elevation ?? 0 };
          await p1Tok.update({ x: 100, y: 500, elevation: 0 }, { animate: false, teleport: true });
          const [reg] = await scene.createEmbeddedDocuments("Region", [
            {
              name: "Gate 3 Difficult Terrain Move",
              visibility: globalThis.CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
              elevation: { bottom: 0, top: 20 },
              shapes: [{ type: "rectangle", x: 200, y: 700, width: 250, height: 300 }]
            }
          ]);
          await reg.createEmbeddedDocuments("RegionBehavior", [
            {
              type: "spycraft2.tacticalZone",
              name: "Difficult Terrain x2",
              system: { terrainMultiplier: 2 }
            }
          ]);
          return {
            ok: true,
            tokId: p1Tok.id,
            startPos,
            prevRound,
            prevTurn,
            terrainId: reg.id,
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        tempTerrainId = prep.terrainId ?? null;
        origPos = prep.startPos ?? { x: 400, y: 600, elevation: 0 };
        origRound = prep.prevRound ?? null;
        origTurn = prep.prevTurn ?? null;
        if (!prep.ok) return { status: "fail", reason: prep.reason, evidence: prep };
        await lead.page.waitForTimeout(350);

        const runMove = async (waypoints, beforeIds) =>
          lead.page.evaluate(
            async ({ fx, tid, pts, prevIds }) => {
              const { tokenMovementState } = await import("/systems/spycraft2/module/apps/token-movement.mjs");
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              const tok = scene.tokens.get(tid);
              const combat = globalThis.game.combats.get(fx.combatId);
              const comb = combat?.combatants?.find(c => c.tokenId === tid) ?? null;
              const actionsBefore = Number(comb?.flags?.spycraft2?.actions?.used ?? 0);
              const beforeState = structuredClone(tokenMovementState(tok));
              await tok.move(pts, { method: "dragging", animate: false });
              await new Promise(r => setTimeout(r, 450));
              const afterState = structuredClone(tokenMovementState(tok));
              const prev = new Set(prevIds);
              const undoMsg = [...globalThis.game.messages.values()]
                .reverse()
                .find(m => !prev.has(m.id) && m.flags?.spycraft2?.undo);
              const actionsAfter = Number(comb?.flags?.spycraft2?.actions?.used ?? 0);
              return {
                beforeState,
                afterState,
                posAfterMove: { x: tok.x, y: tok.y },
                undoMsgId: undoMsg?.id ?? null,
                actionsBefore,
                actionsAfter,
                actionsDelta: actionsAfter - actionsBefore
              };
            },
            { fx: fixtures, tid: prep.tokId, pts: waypoints, prevIds: beforeIds }
          );

        const case1 = await runMove(
          [
            { x: 200, y: 600, elevation: 0 },
            { x: 300, y: 700, elevation: 0 }
          ],
          prep.beforeIds
        );
        if (case1.undoMsgId) moveUndoMsgIds.push(case1.undoMsgId);
        const c1DestOk = case1.posAfterMove.x === 300 && case1.posAfterMove.y === 700;
        const c1Feet = Number(case1.afterState?.feet ?? 0) - Number(case1.beforeState?.feet ?? 0);
        const c1Phys = Object.values(case1.afterState?.physicalReceipts ?? {}).reduce((s, v) => s + Number(v || 0), 0);
        const c1Ok = c1DestOk && c1Feet === 25 && c1Phys === 15 && case1.actionsDelta === 1;

        // Case 2: 2 diagonal steps strictly inside the fixture's `Conflicting Hazard Zone` (x=650..1050, y=500..900, x2):
        //   - Start (600, 400) -> centre (650, 450): 50px above y=500 (outside Conflicting Hazard Zone).
        //   - Step 1 -> (700, 500), centre (750, 550): 100px strictly inside Conflicting Hazard Zone (x2).
        //     1st diagonal = 5 ft physical, 2x = 10 ft charged.
        //   - Step 2 -> (800, 600), centre (850, 650): 200px strictly inside Conflicting Hazard Zone (x2).
        //     2nd diagonal = 10 ft physical, 2x = 20 ft charged.
        //   - Expected Case 2 total: 15 ft physical, 30 ft charged (10 + 20), exact +1 half action.
        const beforeIds2 = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          await combat.update({ round: (combat.round ?? 1) + 1, turn: idx >= 0 ? idx : 0 });
          const comb = combat.combatants.find(c => c.tokenId === p1Tok.id);
          if (comb?.getFlag?.("spycraft2", "actions")) await comb.unsetFlag("spycraft2", "actions");
          await p1Tok.update({ x: 600, y: 400, elevation: 0 }, { animate: false, teleport: true });
          return [...g.messages.keys()];
        }, fixtures);
        await lead.page.waitForTimeout(250);

        const case2 = await runMove(
          [
            { x: 700, y: 500, elevation: 0 },
            { x: 800, y: 600, elevation: 0 }
          ],
          beforeIds2
        );
        if (case2.undoMsgId) moveUndoMsgIds.push(case2.undoMsgId);
        const c2DestOk = case2.posAfterMove.x === 800 && case2.posAfterMove.y === 600;
        const c2Feet = Number(case2.afterState?.feet ?? 0) - Number(case2.beforeState?.feet ?? 0);
        const c2PhysBefore = Object.values(case2.beforeState?.physicalReceipts ?? {}).reduce(
          (s, v) => s + Number(v || 0),
          0
        );
        const c2PhysAfter = Object.values(case2.afterState?.physicalReceipts ?? {}).reduce(
          (s, v) => s + Number(v || 0),
          0
        );
        const c2Phys = c2PhysAfter - c2PhysBefore;
        const c2Ok = c2DestOk && c2Feet === 30 && c2Phys === 15 && case2.actionsDelta === 1;

        const ok = c1Ok && c2Ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Movement conversion mismatch: case1(dest=${c1DestOk}, feet=${c1Feet}/25, phys=${c1Phys}/15, actDelta=${case1.actionsDelta}/1) case2(dest=${c2DestOk}, feet=${c2Feet}/30, phys=${c2Phys}/15, actDelta=${case2.actionsDelta}/1).`,
          evidence: {
            case1: {
              c1DestOk,
              c1Feet,
              c1Phys,
              actionsBefore: case1.actionsBefore,
              actionsAfter: case1.actionsAfter,
              actionsDelta: case1.actionsDelta
            },
            case2: {
              c2DestOk,
              c2Feet,
              c2Phys,
              actionsBefore: case2.actionsBefore,
              actionsAfter: case2.actionsAfter,
              actionsDelta: case2.actionsDelta,
              beforeState: case2.beforeState,
              afterState: case2.afterState
            }
          }
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, rId, mIds, pos, r, t }) => {
              const g = globalThis.game;
              const scene = g.scenes.get(fx.scenes.tactical);
              if (rId) await scene?.deleteEmbeddedDocuments("Region", [rId]);
              for (const mId of mIds) await g.messages.get(mId)?.delete?.();
              const p1Tok = [...(scene?.tokens ?? [])].find(tok => tok.actorId === fx.p1SampleId);
              if (p1Tok && pos) {
                await p1Tok.update(
                  { x: pos.x, y: pos.y, elevation: pos.elevation },
                  { animate: false, teleport: true }
                );
              }
              const combat = g.combats.get(fx.combatId);
              const comb = combat?.combatants?.find(c => c.actorId === fx.p1SampleId);
              if (comb?.getFlag?.("spycraft2", "actions")) await comb.unsetFlag("spycraft2", "actions");
              if (combat && Number.isInteger(r) && Number.isInteger(t)) {
                await combat.update({ round: r, turn: t });
              }
            },
            { fx: fixtures, rId: tempTerrainId, mIds: moveUndoMsgIds, pos: origPos, r: origRound, t: origTurn }
          )
          .catch(() => {});
      }
    }
  );

  await runCheck(
    report,
    only,
    { id: "g3-explosive-destination-invalidation", title: "Explosive blast destination invalidation (Part 2)" },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );
  await runCheck(
    report,
    only,
    {
      id: "g3-opposed-maneuver-displacement",
      title: "Opposed Bull Rush displacement against wall, occupied, and open squares (Part 2)"
    },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );
  await runCheck(
    report,
    only,
    { id: "g3-two-gc-concurrent-races", title: "Simultaneous 2-GC turn, spend, settlement, and Undo races (Part 2)" },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );

  // 10. Simultaneous owner responses (Player1 + Player2 responding concurrently to a Party check request)
  await runCheck(
    report,
    only,
    {
      id: "g3-simultaneous-owner-responses",
      title: "Simultaneous Player1 + Player2 responses to a Party skill check request record both receipts cleanly"
    },
    async () => {
      let reqMsgId = null;
      try {
        await expandSidebar(p1Page, "chat");
        await expandSidebar(p2Page, "chat");
        const beforeIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);

        await lead.page.evaluate(async () => {
          const { requestSkillCheck } = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void requestSkillCheck();
        });
        await lead.page.waitForTimeout(600);
        await lead.page.evaluate(() => {
          const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
          if (!dlg) return;
          const skill = dlg.querySelector('select[name="skill"]');
          if (skill) skill.value = "notice";
          const target = dlg.querySelector('select[name="target"], select[name="audience"]');
          if (target) {
            const partyOpt = [...target.options].find(
              o => /party|all/i.test(o.value) || /party|all/i.test(o.textContent)
            );
            if (partyOpt) target.value = partyOpt.value;
          }
          const dc = dlg.querySelector('input[name="dc"]');
          if (dc) dc.value = "15";
          const btn = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
          btn?.click();
        });
        await lead.page.waitForTimeout(800);

        reqMsgId = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()].reverse().find(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest)
              ?.id ?? null
          );
        }, beforeIds);

        if (!reqMsgId) {
          return { status: "fail", reason: "Precondition not observed: Party skill check request card did not post." };
        }
        await p1Page.waitForTimeout(500);
        await p2Page.waitForTimeout(500);

        const respondOnPlayer = async page => {
          const btn = page
            .locator(`.chat-message[data-message-id="${reqMsgId}"] button`)
            .filter({ hasText: /Roll/i })
            .first();
          if ((await btn.count()) === 0)
            return { clicked: false, reason: "Roll button missing on Party request card." };
          await btn.click({ timeout: 5000 });
          await page.waitForTimeout(400);
          const dlgBtn = page
            .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
            .first();
          if ((await dlgBtn.count()) > 0) {
            await dlgBtn.click({ timeout: 5000 });
            return { clicked: true, submittedDialog: true };
          }
          return { clicked: true, submittedDialog: false };
        };

        const [p1Res, p2Res] = await Promise.all([respondOnPlayer(p1Page), respondOnPlayer(p2Page)]);
        await lead.page.waitForTimeout(1200);

        const state = await lead.page.evaluate(
          ({ id, fx }) => {
            const msg = globalThis.game.messages.get(id);
            const req = msg?.flags?.spycraft2?.checkRequest ?? null;
            const reqId = req?.id ?? null;
            const replyMsgs = reqId
              ? [...globalThis.game.messages.values()].filter(m => m.flags?.spycraft2?.checkRequestId === reqId)
              : [];
            const responders = [...new Set(replyMsgs.map(m => m.flags?.spycraft2?.actorUuid).filter(Boolean))].sort();
            const expectedResponders = [`Actor.${fx.p1SampleId}`, `Actor.${fx.p2SampleId}`].sort();
            return {
              hasRequest: Boolean(req),
              reqId,
              replyCount: replyMsgs.length,
              replyIds: replyMsgs.map(m => m.id).sort(),
              responseCount: responders.length,
              responders,
              expectedResponders,
              exactActorMatch: JSON.stringify(responders) === JSON.stringify(expectedResponders)
            };
          },
          { id: reqMsgId, fx: fixtures }
        );

        // Recipient-visible payload check on Player1 and Player2
        const checkVisible = async page =>
          page.evaluate(
            ({ rId, replyIds }) => {
              const reqVisible = Boolean(document.querySelector(`.chat-message[data-message-id="${rId}"]`));
              const seenReplyIds = replyIds.filter(id =>
                Boolean(document.querySelector(`.chat-message[data-message-id="${id}"]`))
              );
              return { reqVisible, seenReplyIds, allVisible: reqVisible && seenReplyIds.length === replyIds.length };
            },
            { rId: reqMsgId, replyIds: state.replyIds }
          );
        const [p1Visible, p2Visible] = await Promise.all([checkVisible(p1Page), checkVisible(p2Page)]);

        const ok =
          p1Res.clicked &&
          p2Res.clicked &&
          state.replyCount === 2 &&
          state.responseCount === 2 &&
          state.exactActorMatch &&
          p1Visible.allVisible &&
          p2Visible.allVisible;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Expected exactly 2 concurrent receipts from the 2 expected actors visible to both players (replyCount=${state.replyCount}, responseCount=${state.responseCount}, exactActorMatch=${state.exactActorMatch}, p1Visible=${p1Visible.allVisible}, p2Visible=${p2Visible.allVisible}).`,
          evidence: { reqMsgId, p1Res, p2Res, state, p1Visible, p2Visible }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await closeOpenWindows(p1Page).catch(() => {});
        await closeOpenWindows(p2Page).catch(() => {});
        if (reqMsgId) {
          await lead.page.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), reqMsgId).catch(() => {});
        }
      }
    }
  );

  // 11. Repeated clicks (idempotency on rapid double-click of Resolve)
  await runCheck(
    report,
    only,
    {
      id: "g3-repeated-clicks-idempotency",
      title: "Rapid double-click on attack Resolve produces exactly one resolution receipt (idempotent)"
    },
    async () => {
      let msgId = null;
      try {
        const tgtTokId = await lead.page.evaluate(
          fx =>
            [...globalThis.game.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.npcs.gradedStandard)
              ?.id ?? null,
          fixtures
        );
        await setForcedD20(lead.page, 12);
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.npcs.special,
          targetTokenId: tgtTokId
        });
        await clearForcedD20(lead.page);
        msgId = rolled.msgId;
        if (!msgId) return { status: "fail", reason: "Precondition not observed: attack card did not post." };
        await lead.page.waitForTimeout(450);

        const coverSel = lead.page.locator(`.chat-message[data-message-id="${msgId}"] select.sc2-inline-cover`).first();
        if ((await coverSel.count()) > 0) {
          await coverSel.selectOption({ label: "No cover" });
          await lead.page.waitForTimeout(200);
        }

        const beforeState = await lead.page.evaluate(async () => {
          const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
          const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
          return {
            msgIds: [...globalThis.game.messages.keys()],
            journalKeys: Object.keys(entries)
          };
        });
        const resolveBtn = lead.page
          .locator(`.chat-message[data-message-id="${msgId}"] button.sc2-primary-action`)
          .filter({ hasText: /Resolve/i })
          .first();
        if ((await resolveBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Resolve button missing on attack card." };
        }
        // Dispatch two real click events on the same Resolve button in one page task and verify both were delivered.
        const dispatch = await lead.page.evaluate(mId => {
          const card = document.querySelector(`.chat-message[data-message-id="${mId}"]`);
          const btn = [...(card?.querySelectorAll("button.sc2-primary-action") ?? [])].find(b =>
            /Resolve/i.test(b.textContent ?? "")
          );
          if (!btn) return { delivered: 0, found: false };
          let delivered = 0;
          const onCapture = () => {
            delivered += 1;
          };
          btn.addEventListener("click", onCapture, { capture: true });
          try {
            btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
            btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
          } finally {
            btn.removeEventListener("click", onCapture, { capture: true });
          }
          return { delivered, found: true };
        }, msgId);
        if (!dispatch.found || dispatch.delivered !== 2) {
          return {
            status: "fail",
            reason: `Precondition not observed: expected 2 click events delivered on Resolve button, got ${dispatch.delivered}.`,
            evidence: { msgId, dispatch }
          };
        }
        await lead.page.waitForTimeout(900);

        const after = await lead.page.evaluate(
          async ({ id, prevIds, prevJournalKeys }) => {
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const msg = globalThis.game.messages.get(id);
            const entriesMap = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
            const prevKeySet = new Set(prevJournalKeys);
            const newJournalKeys = Object.keys(entriesMap).filter(k => !prevKeySet.has(k));
            const prevSet = new Set(prevIds);
            const addedMsgs = [...globalThis.game.messages.values()]
              .filter(m => !prevSet.has(m.id))
              .map(m => ({
                id: m.id,
                flavor: m.flavor ?? "",
                content: String(m.content ?? "").slice(0, 120),
                flagKeys: Object.keys(m.flags?.spycraft2 ?? {})
              }));
            return {
              resolved: Boolean(msg?.flags?.spycraft2?.attackResolution),
              hit: Boolean(msg?.flags?.spycraft2?.attackResolution?.hit),
              journalEntryCount: newJournalKeys.length,
              newJournalKeys,
              newMessages: addedMsgs.length,
              addedMsgs
            };
          },
          { id: msgId, prevIds: beforeState.msgIds, prevJournalKeys: beforeState.journalKeys }
        );

        const nonUndoMsgs = after.addedMsgs.filter(m => !m.flagKeys.includes("undo"));
        const undoMsgs = after.addedMsgs.filter(m => m.flagKeys.includes("undo"));
        // A hit against a flat-footed target legitimately posts 1 Undo note ("Hit ends ... flat-footedness");
        // idempotency requires strictly 1 journal entry, 0 non-undo messages, and at most 1 Undo note.
        const ok = after.resolved && after.journalEntryCount === 1 && nonUndoMsgs.length === 0 && undoMsgs.length <= 1;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Rapid double-click resolved=${after.resolved}, journalEntryCount=${after.journalEntryCount} (expected 1), nonUndoMsgs=${nonUndoMsgs.length} (expected 0), undoMsgs=${undoMsgs.length} (expected <= 1).`,
          evidence: { msgId, after }
        };
      } finally {
        await clearForcedD20(lead.page).catch(() => {});
        await closeOpenWindows(lead.page).catch(() => {});
        if (msgId) {
          await lead.page.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  await runCheck(
    report,
    only,
    { id: "g3-lead-disconnect-mid-write", title: "Lead GC disconnect mid-write and standby failover (Part 2)" },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );
  await runCheck(
    report,
    only,
    { id: "g3-mob-reload-checkpoints", title: "Mob attack reload checkpoints and resume (Part 2)" },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );

  // 14. Stale linked-token drift: 2 linked tokens of one actor + open real Aim dialog -> advance turn -> submit stale control -> refusal with zero writes
  await runCheck(
    report,
    only,
    {
      id: "g3-stale-linked-token-drift",
      title: "Two linked tokens of one actor refuse a stale UI control after turn drift with zero writes"
    },
    async () => {
      let origTurn = null;
      let extraTokenId = null;
      let extraCombatantId = null;
      try {
        await closeOpenWindows(lead.page);
        const prep = await lead.page.evaluate(async fx => {
          const { combatStamp } = await import("/systems/spycraft2/module/apps/turn-guard.mjs");
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const prevTurn = combat?.turn ?? null;
          const linkedActor = g.actors.get(fx.p1SampleId);
          const existingTok = [...scene.tokens].find(t => t.actorId === linkedActor.id && t.actorLink === true);
          if (!linkedActor || !existingTok) {
            return { ok: false, prevTurn, reason: "Missing linked Agent actor or token." };
          }
          // Create a second linked token + combatant of the same Agent so two linked tokens participate in combat.
          const [dupTok] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: linkedActor.id,
              actorLink: true,
              name: `${linkedActor.name} (Linked Copy)`,
              x: existingTok.x + 100,
              y: existingTok.y,
              elevation: existingTok.elevation ?? 0,
              disposition: existingTok.disposition
            }
          ]);
          const [dupComb] = await combat.createEmbeddedDocuments("Combatant", [
            {
              actorId: linkedActor.id,
              tokenId: dupTok.id,
              sceneId: scene.id,
              initiative: 12
            }
          ]);
          combat.setupTurns?.();
          const linkedTokens = [...scene.tokens].filter(t => t.actorId === linkedActor.id && t.actorLink === true);
          const combatants = linkedTokens
            .map(t => [...combat.combatants].find(c => c.tokenId === t.id))
            .filter(Boolean);
          if (linkedTokens.length < 2 || combatants.length < 2) {
            return {
              ok: false,
              prevTurn,
              extraTokenId: dupTok.id,
              extraCombatantId: dupComb.id,
              reason: `Expected >= 2 linked tokens & combatants for Agent (got ${linkedTokens.length}/${combatants.length}).`
            };
          }
          // Put the first linked token on turn, clear targets so clicking Take Aim opens the real target-picker dialog guarded by staleStampReason.
          const turnIdx = combat.turns.findIndex(c => c.id === combatants[0].id);
          const secondIdx = combat.turns.findIndex(c => c.id === combatants[1].id);
          const otherIdx = combat.turns.findIndex(c => c.actorId !== linkedActor.id);
          if (turnIdx >= 0) await combat.update({ turn: turnIdx });
          if (combatants[0].getFlag?.("spycraft2", "actions")) await combatants[0].unsetFlag("spycraft2", "actions");
          if (combatants[1].getFlag?.("spycraft2", "actions")) await combatants[1].unsetFlag("spycraft2", "actions");
          if (linkedActor.getFlag("spycraft2", "aim")) await linkedActor.unsetFlag("spycraft2", "aim");
          for (const t of globalThis.canvas.tokens.placeables) {
            if (t.isTargeted) t.setTarget(false, { user: g.user, releaseOthers: false });
          }
          const stampA = combatStamp(linkedActor, combatants[0]);
          const stampB = combatStamp(linkedActor, combatants[1]);
          await linkedActor.sheet.render({ force: true });
          return {
            ok: true,
            prevTurn,
            turnIdx,
            secondIdx,
            otherIdx,
            comb0Id: combatants[0].id,
            comb1Id: combatants[1].id,
            extraTokenId: dupTok.id,
            extraCombatantId: dupComb.id,
            linkedTokenCount: linkedTokens.length,
            distinctStamps: stampA.combatantId !== stampB.combatantId
          };
        }, fixtures);
        origTurn = prep.prevTurn ?? null;
        extraTokenId = prep.extraTokenId ?? null;
        extraCombatantId = prep.extraCombatantId ?? null;
        if (!prep.ok) return { status: "fail", reason: prep.reason, evidence: prep };
        await lead.page.waitForTimeout(500);

        const runDriftCase = async (label, targetTurnIdx) => {
          // Reset to combatants[0]'s turn and open the real Aim dialog from the Agent Play sheet
          await lead.page.evaluate(
            async ({ cid, tIdx }) => {
              const combat = globalThis.game.combats.get(cid);
              if (combat && combat.turn !== tIdx) await combat.update({ turn: tIdx });
            },
            { cid: fixtures.combatId, tIdx: prep.turnIdx }
          );
          await lead.page.waitForTimeout(250);
          const aimBtn = lead.page.locator('.spycraft2.sheet.agent [data-action="takeAim"]').first();
          if ((await aimBtn.count()) === 0) {
            return { ok: false, label, reason: "Precondition not observed: [data-action='takeAim'] missing." };
          }
          await aimBtn.click({ timeout: 5000 });
          const dlgSubmit = lead.page
            .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
            .first();
          await dlgSubmit.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
          if ((await dlgSubmit.count()) === 0) {
            return { ok: false, label, reason: "Precondition not observed: Aim target-picker dialog did not open." };
          }

          // Snapshot actor flags, both combatants' actions, weapon ammo, and message count BEFORE turn drift + stale submit
          const snapState = () =>
            lead.page.evaluate(
              ({ fx, c0, c1 }) => {
                const g = globalThis.game;
                const actor = g.actors.get(fx.p1SampleId);
                const combat = g.combats.get(fx.combatId);
                return {
                  msgCount: g.messages.size,
                  actorFlags: structuredClone(actor?.flags?.spycraft2 ?? null),
                  comb0Actions: structuredClone(combat?.combatants.get(c0)?.flags?.spycraft2?.actions ?? null),
                  comb1Actions: structuredClone(combat?.combatants.get(c1)?.flags?.spycraft2?.actions ?? null),
                  weaponAmmo: [...(actor?.items ?? [])]
                    .filter(i => i.type === "weapon")
                    .map(w => ({ id: w.id, shotsLoaded: w.system?.shotsLoaded ?? null }))
                };
              },
              { fx: fixtures, c0: prep.comb0Id, c1: prep.comb1Id }
            );
          const beforeSnap = await snapState();

          // Advance the combat turn to targetTurnIdx while the dialog is open
          const turnMoved = await lead.page.evaluate(
            async ({ cid, nextIdx }) => {
              const combat = globalThis.game.combats.get(cid);
              const before = combat?.turn ?? null;
              await combat.update({ turn: nextIdx });
              return { before, after: combat?.turn ?? null, moved: combat?.turn === nextIdx && nextIdx !== before };
            },
            { cid: fixtures.combatId, nextIdx: targetTurnIdx }
          );
          if (!turnMoved.moved) {
            return {
              ok: false,
              label,
              reason: `Precondition not observed: turn did not move (${JSON.stringify(turnMoved)}).`
            };
          }
          await lead.page.waitForTimeout(300);

          // Submit the stale dialog and require explicit refusal text + zero writes across all snapshotted state
          await dlgSubmit.click({ timeout: 5000 });
          await lead.page.waitForTimeout(500);
          const afterSnap = await snapState();
          const uiDiag = await lead.page.evaluate(() => {
            const openDlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            const validationText = openDlg?.textContent?.trim() ?? "";
            const notifs = [...document.querySelectorAll("#notifications .notification")]
              .map(n => n.textContent?.trim())
              .slice(-4);
            return {
              dialogStillOpen: Boolean(openDlg),
              refusalMentioned: /turn moved on|changed|close it|own turn/i.test(
                `${validationText}\n${notifs.join("\n")}`
              ),
              validationText: validationText.slice(0, 200),
              notifs
            };
          });
          // Close the held-open stale dialog before the next case
          await lead.page.evaluate(() => {
            for (const d of document.querySelectorAll("dialog[open]")) d.close?.();
          });
          const zeroWrites = JSON.stringify(beforeSnap) === JSON.stringify(afterSnap);
          const caseOk = uiDiag.refusalMentioned && zeroWrites && afterSnap.actorFlags?.aim == null;
          return { ok: caseOk, label, turnMoved, zeroWrites, uiDiag, beforeSnap, afterSnap };
        };

        // Case 1: drift to the SAME actor's second linked token (combatants[1])
        const sameActorDrift = await runDriftCase("same-actor-second-linked-token", prep.secondIdx);
        // Case 2: drift to a different actor's combatant
        const otherActorDrift = await runDriftCase("other-actor-combatant", prep.otherIdx);

        const ok = prep.distinctStamps && sameActorDrift.ok && otherActorDrift.ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Stale linked-token drift check failed (sameActorOk=${sameActorDrift.ok}, otherActorOk=${otherActorDrift.ok}).`,
          evidence: { prep, sameActorDrift, otherActorDrift }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, turn, tokId, combId }) => {
              const g = globalThis.game;
              const actor = g.actors.get(fx.p1SampleId);
              if (actor?.getFlag("spycraft2", "aim")) await actor.unsetFlag("spycraft2", "aim").catch(() => {});
              const combat = g.combats.get(fx.combatId);
              if (combId) await combat?.deleteEmbeddedDocuments("Combatant", [combId]).catch(() => {});
              const scene = g.scenes.get(fx.scenes.tactical);
              if (tokId) await scene?.deleteEmbeddedDocuments("Token", [tokId]).catch(() => {});
              combat?.setupTurns?.();
              if (combat && Number.isInteger(turn)) await combat.update({ turn });
            },
            { fx: fixtures, turn: origTurn, tokId: extraTokenId, combId: extraCombatantId }
          )
          .catch(() => {});
      }
    }
  );

  // 15. Stale Shift-click: Shift-click a real superseded Blast damage card button -> compare documents before & after (zero writes!)
  await runCheck(
    report,
    only,
    {
      id: "g3-stale-shift-click",
      title: "Shift-clicking Place Ground Zero on a real superseded Blast card produces zero document writes"
    },
    async () => {
      let tempWeaponId = null;
      let dmgMsgId = null;
      try {
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name", "system.damage"] });
          const blastEntry = [...idx].find(
            e => /rocket|fragmentation/i.test(e.name) && String(e.system?.damage ?? "").includes("d")
          );
          if (!blastEntry) return { ok: false, reason: "No Blast weapon found." };
          const wObj = (await pack.getDocument(blastEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const { rollAgentWeaponDamage } = await import("/systems/spycraft2/module/apps/damage-application.mjs");
          const before = new Set([...g.messages.keys()]);
          void rollAgentWeaponDamage(attacker, w, { dialog: false, skipDialog: true });
          let msg = null;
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
            msg = [...g.messages.values()]
              .reverse()
              .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (msg) break;
          }
          if (!msg) return { ok: false, weaponId: w.id, reason: "Blast damage card did not post." };
          // Supersede the card so its Blast control is now stale!
          await msg.setFlag("spycraft2", "superseded", true);
          return { ok: true, weaponId: w.id, msgId: msg.id };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        dmgMsgId = setup.msgId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };
        await lead.page.waitForTimeout(450);

        const snapshotDocs = () =>
          lead.page.evaluate(
            ({ fx, mId }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              const srcMsg = globalThis.game.messages.get(mId);
              return {
                msgCount: globalThis.game.messages.size,
                sourceCardFlags: structuredClone(srcMsg?.flags?.spycraft2 ?? null),
                tokens: [...scene.tokens].map(t => ({
                  id: t.id,
                  x: t.x,
                  y: t.y,
                  acc: t.actor?.system?.damageTrack?.accumulated ?? 0,
                  vit: t.actor?.system?.vitality?.value ?? null
                }))
              };
            },
            { fx: fixtures, mId: dmgMsgId }
          );

        const beforeMsgIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
        const beforeDocs = await snapshotDocs();

        // Attempt a real Shift-click on the stale Blast button (must be rendered so the test exercises the control!)
        const blastBtn = lead.page
          .locator(`.chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Place Ground Zero|Blast/i })
          .first();
        const buttonPresent = (await blastBtn.count()) > 0;
        const buttonDisabled = buttonPresent ? await blastBtn.isDisabled() : false;
        const buttonLabel = buttonPresent ? ((await blastBtn.textContent())?.trim() ?? "") : "";
        const buttonTooltip = buttonPresent
          ? ((await blastBtn.getAttribute("data-tooltip")) ?? (await blastBtn.getAttribute("title")) ?? "")
          : "";
        if (!buttonPresent) {
          return {
            status: "fail",
            reason: "Precondition not observed: Blast button was not rendered on the superseded damage card.",
            evidence: { dmgMsgId, buttonPresent }
          };
        }
        const outcomeCase = buttonDisabled ? "button-disabled" : "shift-clicked";
        if (!buttonDisabled) {
          await blastBtn.click({ modifiers: ["Shift"], timeout: 5000 });
          await lead.page.waitForTimeout(500);
        }

        const afterDocs = await snapshotDocs();
        const afterUi = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          const added = [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id))
            .map(m => ({
              id: m.id,
              flavor: m.flavor,
              content: String(m.content ?? "").slice(0, 160),
              flags: Object.keys(m.flags?.spycraft2 ?? {})
            }));
          const notifs = [...document.querySelectorAll("#notifications .notification")]
            .map(n => n.textContent?.trim())
            .slice(-4);
          const groundZeroPrompt = notifs.some(n => /ground zero|place.*blast|click.*map/i.test(n));
          const openBlastDialog = [...document.querySelectorAll("dialog[open]")].some(d =>
            /blast|ground zero/i.test(d.textContent ?? "")
          );
          return { added, notifs, groundZeroPrompt, openBlastDialog };
        }, beforeMsgIds);
        const newMsgs = afterUi.added;
        const zeroTokenWrites = JSON.stringify(beforeDocs.tokens) === JSON.stringify(afterDocs.tokens);
        const sourceCardFlagsUnchanged =
          JSON.stringify(beforeDocs.sourceCardFlags) === JSON.stringify(afterDocs.sourceCardFlags);
        const msgDelta = afterDocs.msgCount - beforeDocs.msgCount;
        // Shift-click on a superseded card must NOT render "Place Ground Zero", open Blast placement, or mutate source card / staged blast flags;
        // only the read-only "Blast damage by distance" reference button renders and posts the reference card (flags=[]).
        const placeGroundZeroAbsent = !/Place Ground Zero/i.test(buttonLabel);
        const noStagedMutation =
          placeGroundZeroAbsent &&
          newMsgs.every(m => m.flags.length === 0) &&
          !afterUi.groundZeroPrompt &&
          !afterUi.openBlastDialog;
        const userReasonShown =
          outcomeCase === "shift-clicked" &&
          buttonLabel === "Blast damage by distance" &&
          newMsgs.length === 1 &&
          /Blast,.*damage at Ground Zero/i.test(newMsgs[0].content);
        const ok = zeroTokenWrites && sourceCardFlagsUnchanged && noStagedMutation && userReasonShown;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Stale Shift-click failed (case=${outcomeCase}, buttonLabel=${buttonLabel}, zeroTokenWrites=${zeroTokenWrites}, sourceCardFlagsUnchanged=${sourceCardFlagsUnchanged}, noStagedMutation=${noStagedMutation}, userReasonShown=${userReasonShown}, groundZeroPrompt=${afterUi.groundZeroPrompt}).`,
          evidence: {
            dmgMsgId,
            outcomeCase,
            buttonPresent,
            buttonDisabled,
            buttonLabel,
            buttonTooltip,
            zeroTokenWrites,
            sourceCardFlagsUnchanged,
            noStagedMutation,
            userReasonShown,
            msgDelta,
            afterUi
          }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, mId }) => {
              if (wId) await globalThis.game.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
            },
            { fx: fixtures, wId: tempWeaponId, mId: dmgMsgId }
          )
          .catch(() => {});
      }
    }
  );

  await runCheck(
    report,
    only,
    {
      id: "g3-suppressive-fire-crossing-expiry",
      title: "Suppressive Fire real movement crossing and turn expiry (Part 2)"
    },
    async () => ({ status: "not-tested", reason: "Deferred to Gate 3 Part 2 PR (stacked after #895)." })
  );

  // 17. Reverse-order / conflicting Undo
  await runCheck(
    report,
    only,
    {
      id: "g3-reverse-order-conflicting-undo",
      title: "Conflicting out-of-order Undo is refused; reverse-order Undo restores exact original balance"
    },
    async () => {
      const createdIds = [];
      try {
        const res = await lead.page.evaluate(async fx => {
          const { withUndo, applyUndo, movedSince } = await import("/systems/spycraft2/module/apps/undo.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.layoutStressAgentId);
          const origVit = Number(actor.system?.vitality?.value ?? 10);
          const beforeIds = new Set([...g.messages.keys()]);

          await withUndo([actor], "Gate 3 Undo A (-2)", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, origVit - 2) });
          });
          const msgA = [...g.messages.values()].reverse().find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.undo);
          if (msgA) beforeIds.add(msgA.id);

          const afterA = Number(actor.system?.vitality?.value ?? 0);
          await withUndo([actor], "Gate 3 Undo B (-3)", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, afterA - 3) });
          });
          const msgB = [...g.messages.values()].reverse().find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.undo);
          const afterB = Number(actor.system?.vitality?.value ?? 0);

          if (!msgA || !msgB) {
            return {
              ok: false,
              reason: "withUndo did not post both Undo receipts.",
              createdIds: [msgA?.id, msgB?.id].filter(Boolean)
            };
          }

          const entryA = msgA.flags.spycraft2.undo?.entries?.[0] ?? null;
          const conflictPaths = entryA ? movedSince(entryA, actor) : [];
          const conflictDetected = Array.isArray(conflictPaths) && conflictPaths.includes("system.vitality.value");

          // Attempt out-of-order Undo of A while B is still applied; cancel the confirmation dialog if opened.
          const undoAPromise = applyUndo(msgA);
          for (let i = 0; i < 15; i++) {
            await new Promise(r => setTimeout(r, 80));
            const cancelBtn = document.querySelector(
              'dialog[open] footer button[data-action="cancel"], dialog[open] footer button[data-action="no"]'
            );
            if (cancelBtn) {
              cancelBtn.click();
              break;
            }
          }
          await undoAPromise.catch(() => {});
          const vitAfterConflictAttempt = Number(actor.system?.vitality?.value ?? 0);
          const msgADoneAfterCancel = Boolean(msgA.flags?.spycraft2?.undo?.done);

          await applyUndo(msgB);
          const vitAfterUndoB = Number(actor.system?.vitality?.value ?? 0);
          await applyUndo(msgA);
          const vitAfterUndoA = Number(actor.system?.vitality?.value ?? 0);

          const ok =
            conflictDetected &&
            !msgADoneAfterCancel &&
            vitAfterConflictAttempt === afterB &&
            vitAfterUndoB === afterA &&
            vitAfterUndoA === origVit;
          return {
            ok,
            createdIds: [msgA.id, msgB.id],
            origVit,
            afterA,
            afterB,
            conflictPaths,
            conflictDetected,
            msgADoneAfterCancel,
            vitAfterConflictAttempt,
            vitAfterUndoB,
            vitAfterUndoA
          };
        }, fixtures);
        if (Array.isArray(res.createdIds)) createdIds.push(...res.createdIds);
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok ? "" : (res.reason ?? "Conflicting or reverse-order Undo did not preserve exact state."),
          evidence: res
        };
      } finally {
        for (const id of createdIds) {
          await lead.page.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 18a & 18b. Mid-Blast reload before settlement & moved-target Undo, split by controlled Fortitude stun save outcome:
  //   - stun-pass: passed stun save -> must settle, move, reuse recorded dice, and Undo back to exact position (passes now).
  //   - stun-fail: failed stun save -> must apply registered `stunned` status with duration and remove it on Undo (tracks #862).
  for (const blastVariant of [
    {
      id: "g3-blast-reload-and-moved-undo-stun-pass",
      title: "Mid-Blast reload (passed stun save) reuses recorded dice, moves target, and Undo restores exact position",
      expectStunned: false,
      fortBase: 100,
      stunDie: 20
    },
    {
      id: "g3-blast-reload-and-moved-undo-stun-fail",
      title:
        "Mid-Blast reload (failed stun save) applies registered stunned status with duration and Undo removes it (#862)",
      expectStunned: true,
      fortBase: -20,
      stunDie: 1
    }
  ]) {
    await runCheck(report, only, { id: blastVariant.id, title: blastVariant.title }, async () => {
      let dmgMsgId = null;
      let targetTokId = null;
      let origPos = null;
      let preTeleportPos = null;
      let preTeleportSaves = null;
      try {
        const setup = await lead.page.evaluate(
          async ({ fx, fortBase }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            if (!tok) return { ok: false, reason: "Missing ungradedStandard token." };
            const capturedPos = { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
            const capturedSaves = {
              refBase: Number(tok.actor.system?.saves?.ref?.base ?? 0),
              refMisc: Number(tok.actor.system?.saves?.ref?.misc ?? 0),
              fortBase: Number(tok.actor.system?.saves?.fort?.base ?? 0),
              fortMisc: Number(tok.actor.system?.saves?.fort?.misc ?? 0),
              damageTrack: structuredClone(tok.actor.system?.damageTrack ?? {})
            };
            await tok.update({ x: 1400, y: 700, elevation: 0 }, { animate: false, teleport: true });
            await tok.actor.update({
              "system.saves.ref.base": 100,
              "system.saves.ref.misc": 100,
              "system.saves.fort.base": fortBase,
              "system.saves.fort.misc": 0,
              "system.damageTrack.accumulated": 0,
              "system.damageTrack.failures": 0,
              "system.damageTrack.state": "active"
            });
            return { ok: true, tokId: tok.id, capturedPos, capturedSaves };
          },
          { fx: fixtures, fortBase: blastVariant.fortBase }
        );
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };
        targetTokId = setup.tokId;
        preTeleportPos = setup.capturedPos;
        preTeleportSaves = setup.capturedSaves;
        await lead.page.waitForTimeout(450);

        origPos = await lead.page.evaluate(
          ({ fx, tid }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
            return tok ? { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 } : null;
          },
          { fx: fixtures, tid: targetTokId }
        );

        const midState = await lead.page.evaluate(
          async ({ fx, tid, stunDie }) => {
            const { openBlast, exits } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
            const { boxOf } = await import("/systems/spycraft2/module/apps/map.mjs");
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(tid);
            const placeable = globalThis.canvas.tokens.placeables.find(t => t.id === tid);
            const box = boxOf(placeable);
            const msg = await globalThis.ChatMessage.create({
              content: "<p>Gate 3 Mid-Blast Reload & Moved Undo</p>",
              speaker: { alias: "Game Control" },
              flags: {
                spycraft2: {
                  checkKind: "damage",
                  effectiveTotal: 16,
                  weaponQualities: "BLS (10 ft.)"
                }
              }
            });
            const frozen = {
              version: 1,
              scene: scene.uuid,
              size: globalThis.canvas.grid.size,
              square: globalThis.canvas.grid.distance ?? 5,
              diagonal: "5105",
              rolled: 16,
              increment: 10,
              type: "explosive",
              origin: { x: box.x, y: box.y, elevation: box.elevation ?? 0 },
              originBox: { x: box.x, y: box.y, width: box.width, height: box.height, elevation: box.elevation ?? 0 },
              targets: [
                {
                  uuid: tok.actor.uuid,
                  tokenUuid: tok.uuid,
                  name: tok.name,
                  box,
                  ring: 0,
                  distanceFeet: 0,
                  damage: 16,
                  route: "clear",
                  cannotMove: false,
                  grade: 0,
                  moved: "none"
                }
              ]
            };
            const session = await openBlast(msg, frozen);
            const dests = exits(frozen, frozen.targets[0]);
            if (!dests.length) return { ok: false, dmgMsgId: msg.id, reason: "No escape squares available." };
            session.data.evidence = {
              "target-0": [
                { formula: "1d20", purpose: "escape", occurrence: 0, total: 17 },
                { formula: "1d20", purpose: "damage-lethal", occurrence: 0, total: 20 },
                { formula: "1d20", purpose: "stun", occurrence: 0, total: stunDie }
              ]
            };
            await session.persist();
            const entryBefore = await session.journal.get("target-0");
            return { ok: !entryBefore, dmgMsgId: msg.id, chosen: dests[0], recordedDie: 17, stunDie };
          },
          { fx: fixtures, tid: targetTokId, stunDie: blastVariant.stunDie }
        );
        dmgMsgId = midState.dmgMsgId ?? null;
        if (!midState.ok) {
          return { status: "fail", reason: midState.reason ?? "Pre-reload blast setup failed.", evidence: midState };
        }

        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");
        await lead.page.waitForTimeout(500);

        const resumed = await lead.page.evaluate(
          async ({ fx, mId, tid, chosen }) => {
            const { openBlast, settleTarget, undoBlast } =
              await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
            const { boxOf } = await import("/systems/spycraft2/module/apps/map.mjs");
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(tid);
            const placeable = globalThis.canvas.tokens.placeables.find(t => t.id === tid);
            const msg = globalThis.game.messages.get(mId);
            const session = await openBlast(msg);
            const storedDamageTrackBefore = structuredClone(tok.actor?.system?.damageTrack ?? null);
            const storedDamageTrackSourceBefore = structuredClone(tok.actor?._source?.system?.damageTrack ?? null);
            const freshNpc = globalThis.game.actors.get(fx.npcs.gradedStandard);
            const freshNpcDamageTrack = structuredClone(freshNpc?.system?.damageTrack ?? null);
            const freshNpcDamageTrackSource = structuredClone(freshNpc?._source?.system?.damageTrack ?? null);

            let entry = null;
            let settleError = null;
            try {
              entry = await settleTarget(session, 0, chosen);
            } catch (e) {
              settleError = e?.message ?? String(e);
            }
            if (settleError) {
              const journalEntry = await session.journal.get("target-0");
              return {
                settleError,
                journalReason: journalEntry?.reason ?? "",
                journalState: journalEntry?.state ?? null,
                tokAfterError: { x: tok.x, y: tok.y }
              };
            }
            await new Promise(r => setTimeout(r, 300));
            const posAfterSettle = { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
            const usedEscapeDie = session.data.plans?.["target-0"]?.plan?.saves?.[0]?.die ?? null;
            const stunnedEffectAfterSettle =
              [...(tok.actor?.effects ?? [])].find(ef => ef.statuses?.has?.("stunned")) ?? null;
            const stunnedAfterSettle = {
              hasStunned: Boolean(tok.actor?.statuses?.has?.("stunned")),
              durationRounds: Number(stunnedEffectAfterSettle?.duration?.value ?? 0)
            };
            const entryBeforeUndo = await session.journal.get("target-0");
            const plan = session.data.plans?.["target-0"]?.plan ?? null;

            const buildSnap = () => {
              const values = {};
              for (const key of Object.keys(plan?.patch ?? {})) {
                values[key] = structuredClone(globalThis.foundry.utils.getProperty(tok.actor, key) ?? null);
              }
              return {
                conditionId: plan?.conditionId,
                uuid: tok.actor.uuid,
                box: placeable ? boxOf(placeable) : null,
                position: { x: tok.x, y: tok.y },
                values,
                effects: [...(tok.actor?.effects ?? [])].map(e => e.toObject())
              };
            };
            const snapBeforeUndo = buildSnap();

            let undoError = null;
            let undoStack = "";
            try {
              await undoBlast(session);
            } catch (e) {
              undoError = e?.message ?? String(e);
              undoStack = String(e?.stack ?? "");
            }
            await new Promise(r => setTimeout(r, 300));
            const snapAfterUndo = buildSnap();
            const posAfterUndo = { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
            const stunnedAfterUndo = Boolean(tok.actor?.statuses?.has?.("stunned"));
            const journalAfterUndo = await session.journal.get("target-0");

            const diffKeys = (a, b) => {
              const diffs = [];
              const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
              for (const k of keys) {
                if (JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])) {
                  diffs.push({ key: k, expected: a?.[k], actual: b?.[k] });
                }
              }
              return diffs;
            };

            return {
              settledState: entry?.state ?? null,
              usedEscapeDie,
              posAfterSettle,
              posAfterUndo,
              stunnedAfterSettle,
              stunnedAfterUndo,
              undoError,
              undoStack,
              undoDiag: undoError
                ? {
                    storedDamageTrackBefore,
                    storedDamageTrackSourceBefore,
                    freshNpcDamageTrack,
                    freshNpcDamageTrackSource,
                    journalAfterUndoState: journalAfterUndo?.state ?? null,
                    journalAfterUndoReason: journalAfterUndo?.reason ?? null,
                    diffAfterVsSnapBeforeUndo: diffKeys(entryBeforeUndo?.after, snapBeforeUndo),
                    diffBeforeVsSnapAfterUndo: diffKeys(entryBeforeUndo?.before, snapAfterUndo)
                  }
                : null
            };
          },
          { fx: fixtures, mId: dmgMsgId, tid: targetTokId, chosen: midState.chosen }
        );

        if (resumed.settleError || resumed.undoError) {
          return {
            status: "fail",
            reason: resumed.settleError
              ? `Blast settlement failed after reload: ${resumed.settleError} (journal reason: ${resumed.journalReason || "none"})`
              : `Blast Undo failed after reload: ${resumed.undoError}`,
            evidence: { origPos, midState, resumed }
          };
        }

        const moved = resumed.posAfterSettle.x !== origPos.x || resumed.posAfterSettle.y !== origPos.y;
        const exactRestored =
          resumed.posAfterUndo.x === origPos.x &&
          resumed.posAfterUndo.y === origPos.y &&
          resumed.posAfterUndo.elevation === origPos.elevation;
        const stunOk = blastVariant.expectStunned
          ? resumed.stunnedAfterSettle.hasStunned &&
            resumed.stunnedAfterSettle.durationRounds > 0 &&
            !resumed.stunnedAfterUndo
          : !resumed.stunnedAfterSettle.hasStunned && !resumed.stunnedAfterUndo;
        const ok =
          resumed.settledState === "complete" &&
          resumed.usedEscapeDie === midState.recordedDie &&
          moved &&
          exactRestored &&
          stunOk;

        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Mid-Blast reload/undo mismatch (usedEscapeDie=${resumed.usedEscapeDie}, moved=${moved}, exactRestored=${exactRestored}, stunOk=${stunOk}).`,
          evidence: { origPos, midState, resumed, moved, exactRestored, stunOk }
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, mId, tid, restorePos, restoreSaves }) => {
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
              if (tid && restorePos) {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
                await tok?.update(
                  { x: restorePos.x, y: restorePos.y, elevation: restorePos.elevation },
                  { animate: false, teleport: true }
                );
                if (restoreSaves && tok?.actor) {
                  await tok.actor.update({
                    "system.saves.ref.base": restoreSaves.refBase,
                    "system.saves.ref.misc": restoreSaves.refMisc,
                    "system.saves.fort.base": restoreSaves.fortBase,
                    "system.saves.fort.misc": restoreSaves.fortMisc,
                    "system.damageTrack.accumulated": restoreSaves.damageTrack?.accumulated ?? 0,
                    "system.damageTrack.failures": restoreSaves.damageTrack?.failures ?? 0,
                    "system.damageTrack.state": restoreSaves.damageTrack?.state ?? "active"
                  });
                }
                const clearFx = [...(tok?.actor?.effects ?? [])]
                  .filter(e => [...(e.statuses ?? [])].some(s => ["stunned", "dead", "unconscious"].includes(s)))
                  .map(e => e.id);
                if (clearFx.length) await tok.actor.deleteEmbeddedDocuments("ActiveEffect", clearFx);
              }
            },
            {
              fx: fixtures,
              mId: dmgMsgId,
              tid: targetTokId,
              restorePos: preTeleportPos ?? origPos,
              restoreSaves: preTeleportSaves
            }
          )
          .catch(() => {});
      }
    });
  }

  return { gcClient: gc1, gc2Client: gc2 };
}
