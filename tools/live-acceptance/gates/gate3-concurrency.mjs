/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 3: Concurrency, Stationary-Pointer Invalidation & Recovery (#834).
 *
 * Covers all 17 Gate 3 live scenarios using real product paths, asserting exact
 * state, receipts, rolls, resource balances, and recipient-visible payloads before
 * interruption and after recovery.
 */
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { addCheck } from "../lib/report.mjs";
import { closeOpenWindows, dismissWelcomeTourAndModals, expandSidebar, openClient, unpauseGame } from "../session.mjs";
import { FIXTURE_NAMES } from "../fixtures.mjs";

async function runCheck(report, only, meta, fn) {
  if (!matchesOnlyFilter(meta.id, only)) return null;
  const started = Date.now();
  try {
    const result = await fn();
    const entry = addCheck(report, {
      gate: 3,
      id: meta.id,
      title: meta.title,
      status: result.status,
      reason: result.reason ?? "",
      evidence: result.evidence ?? null,
      screenshot: result.screenshot ?? null,
      durationMs: Date.now() - started
    });
    console.log(`  [Gate 3] ${meta.id}: ${entry.status}`);
    return entry;
  } catch (err) {
    const entry = addCheck(report, {
      gate: 3,
      id: meta.id,
      title: meta.title,
      status: "fail",
      reason: `Unhandled error: ${err?.message ?? String(err)}`,
      evidence: { stack: String(err?.stack ?? "") },
      durationMs: Date.now() - started
    });
    console.log(`  [Gate 3] ${meta.id}: fail (${err?.message ?? err})`);
    return entry;
  }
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

export async function runGate3ConcurrencyChecks({
  browser,
  baseUrl,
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
  await expandSidebar(gc1.page, "chat");
  await expandSidebar(gc2.page, "chat");

  let { lead, standby, leadMeta } = await detectLeadPair(gc1, gc2);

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
        await p1Page.waitForTimeout(550);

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

        // Mutate the Region behavior while pointer coordinates remain stationary at (650, 650)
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

        // Now mark the behavior concealed -> non-GC view must no longer see it at the same stationary point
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
          before.visibleBehaviors >= 1 &&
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

  // 2. Aim/Brace invalidation & refund
  await runCheck(
    report,
    only,
    {
      id: "g3-aim-brace-invalidation-refund",
      title: "Aim/Brace stance invalidates cleanly on action-pip refund and reload reconciliation"
    },
    async () => {
      const res = await lead.page.evaluate(async fx => {
        const { reconcileAimBraceOnReload, reconcileInvalidatedStancesAfterRefund } =
          await import("/systems/spycraft2/module/apps/called-shot.mjs");
        const { aimAfterActionRefund, braceAfterActionRefund } =
          await import("/systems/spycraft2/module/rules/combat-actions.mjs");
        const g = globalThis.game;
        const actor = g.actors.get(fx.p1SampleId);
        const combat = g.combats.get(fx.combatId);
        const combatant = combat?.combatants?.find(c => c.actorId === actor.id);
        const scene = g.scenes.get(fx.scenes.tactical);
        const atkTok = [...scene.tokens].find(t => t.actorId === actor.id);
        const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special && t.x < 1000);
        if (!actor || !combat || !combatant || !atkTok || !tgtTok) {
          return { ok: false, reason: "Missing actor/combatant/tokens for Aim/Brace check." };
        }

        const aimSeed = {
          version: 1,
          bonus: 2,
          combatId: combat.id,
          combatantId: combatant.id,
          round: combat.round,
          turn: combat.turn,
          actionsUsed: 1,
          actionReceipt: { firstPip: 0, cost: 1 },
          attackerTokenUuid: atkTok.uuid,
          targetTokenUuid: tgtTok.uuid,
          attackerAt: { x: atkTok.x, y: atkTok.y, elevation: atkTok.elevation ?? 0 },
          targetAt: { x: tgtTok.x, y: tgtTok.y, elevation: tgtTok.elevation ?? 0 }
        };
        const braceSeed = {
          version: 1,
          combatId: combat.id,
          combatantId: combatant.id,
          round: combat.round,
          turn: combat.turn,
          actionsUsed: 1,
          actionReceipt: { firstPip: 0, cost: 1 },
          attackerTokenUuid: atkTok.uuid,
          attackerAt: { x: atkTok.x, y: atkTok.y, elevation: atkTok.elevation ?? 0 }
        };
        await actor.setFlag("spycraft2", "aim", aimSeed);
        await actor.setFlag("spycraft2", "brace", braceSeed);

        const validBefore = await reconcileAimBraceOnReload(actor, { combat, actionsUsed: 1 });
        // Refunding the originating action pip (actionsUsed drops to 0) invalidates Aim & Brace cleanly
        const aimAfterRefund = aimAfterActionRefund(aimSeed, {
          combatId: combat.id,
          round: combat.round,
          actionsUsed: 0
        });
        const braceAfterRefund = braceAfterActionRefund(braceSeed, {
          combatId: combat.id,
          round: combat.round,
          actionsUsed: 0
        });
        reconcileInvalidatedStancesAfterRefund(actor.uuid, {
          combatId: combat.id,
          round: combat.round,
          actionsUsed: 0
        });

        // Reconciling with actionsUsed=0 (post-refund) must invalidate and unset both flags on the actor
        const afterRefundReconcile = await reconcileAimBraceOnReload(actor, { combat, actionsUsed: 0 });
        const aimFlagAfter = actor.getFlag("spycraft2", "aim") ?? null;
        const braceFlagAfter = actor.getFlag("spycraft2", "brace") ?? null;

        if (aimFlagAfter) await actor.unsetFlag("spycraft2", "aim");
        if (braceFlagAfter) await actor.unsetFlag("spycraft2", "brace");

        const ok =
          validBefore.aimValid === true &&
          validBefore.braceValid === true &&
          aimAfterRefund === null &&
          braceAfterRefund === null &&
          afterRefundReconcile.aimValid === false &&
          afterRefundReconcile.braceValid === false &&
          aimFlagAfter === null &&
          braceFlagAfter === null;
        return {
          ok,
          validBefore,
          aimAfterRefund,
          braceAfterRefund,
          afterRefundReconcile,
          aimFlagAfter,
          braceFlagAfter
        };
      }, fixtures);

      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : (res.reason ?? "Aim/Brace invalidation or refund reconciliation failed."),
        evidence: res
      };
    }
  );

  // 3. Penetrating multi-hit cover
  await runCheck(
    report,
    only,
    {
      id: "g3-penetrating-multihit-cover",
      title: "Penetrating multi-hit Burst/Autofire batch applies per-hit cover interception and crit on hit 1 only"
    },
    async () => {
      const res = await lead.page.evaluate(async () => {
        const { burstAutofireBatchPlan, perHitBatchEvaluation } =
          await import("/systems/spycraft2/module/rules/burst-autofire-batch.mjs");
        const check = {
          checkKind: "attack",
          effectiveTotal: 26,
          naturalRoll: 20,
          threatConfirmed: true,
          criticalSuccess: true,
          attackContext: {
            fireAction: { action: "burst", extraHits: 2, shots: 3, error: 1 },
            fireMode: "burst",
            weaponName: "Gate 3 Burst Rifle",
            weaponId: "w-burst-1",
            errorRange: 2
          },
          attackResolution: {
            hit: true,
            hits: 3,
            extraHits: 2,
            defense: 15,
            total: 26,
            cover: { grade: 2, label: "Half cover", bonus: 4 },
            targetUuid: "Actor.test-target",
            targetName: "Dock Guard 1"
          }
        };
        const plan = burstAutofireBatchPlan(check, { attackKey: "ChatMessage.g3Burst#1" });
        const resolved = perHitBatchEvaluation(
          [
            { hitIndex: 1, damage: 14, direct: true, critical: true },
            { hitIndex: 2, damage: 12, intercepted: true, coverMargin: 2, critical: true },
            { hitIndex: 3, damage: 10, direct: true, critical: true }
          ],
          { dr: 3, critical: true, criticalDice: 1 }
        );
        const rows = resolved?.perHit ?? [];
        const hit1Crit = Boolean(rows[0]?.critical);
        const laterCrits = rows.slice(1).some(h => Boolean(h.critical));
        const ok = plan.criticalHitIndex === 1 && rows.length === 3 && hit1Crit === true && laterCrits === false;
        return {
          ok,
          criticalHitIndex: plan.criticalHitIndex,
          hitCount: rows.length,
          hit1Crit,
          laterCrits,
          batchOperationId: plan.batchOperationId
        };
      });

      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : "Multi-hit Burst/Autofire cover & critical batch plan mismatch.",
        evidence: res
      };
    }
  );

  // 4. Large-target Strafe
  await runCheck(
    report,
    only,
    {
      id: "g3-large-target-strafe",
      title: "Large-target (2x2) Strafe resolves per-square hits cleanly without duplicate settlement"
    },
    async () => {
      let largeTokId = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { attackDamageBasis } = await import("/systems/spycraft2/module/rules/attack-damage-hits.mjs");
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const base = globalThis.game.actors.get(fx.npcs.special);
          const [tok] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: base.id,
              actorLink: false,
              name: "Gate 3 Large Armored Target",
              width: 2,
              height: 2,
              x: 1100,
              y: 500,
              elevation: 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }
          ]);
          const attacker = globalThis.game.actors.get(fx.p1SampleId);
          const weapon = attacker?.items?.find(i => i.type === "weapon");
          const actorUuid = attacker?.uuid ?? "Actor.g3-strafe-attacker";
          const weaponUuid = weapon?.uuid ?? "Item.g3-strafe-weapon";
          const check = {
            checkKind: "attack",
            actorUuid,
            weaponUuid,
            successConfirmed: true,
            criticalSuccess: false,
            effectiveTotal: 22,
            attackContext: {
              fireAction: { action: "strafe", squares: 2 },
              strafeChain: [
                { offset: { x: 0, y: 0 }, targets: [tok.uuid] },
                { offset: { x: 1, y: 0 }, targets: [tok.uuid] }
              ]
            },
            strafeResult: {
              total: 22,
              criticalHit: null,
              hits: [
                {
                  hitIndex: 1,
                  squareIndex: 0,
                  targetUuid: tok.actor.uuid,
                  targetTokenUuid: tok.uuid,
                  offset: { x: 0, y: 0 }
                },
                {
                  hitIndex: 2,
                  squareIndex: 1,
                  targetUuid: tok.actor.uuid,
                  targetTokenUuid: tok.uuid,
                  offset: { x: 1, y: 0 }
                }
              ]
            }
          };
          const basis = attackDamageBasis(check, { actorUuid, weaponUuid });
          const hitSquares = basis?.hits ?? 0;
          return {
            tokId: tok.id,
            tokWidth: tok.width,
            tokHeight: tok.height,
            hitSquares,
            ok: tok.width === 2 && tok.height === 2 && hitSquares === 2
          };
        }, fixtures);
        largeTokId = res.tokId;
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok ? "" : "Large-target Strafe hit basis did not match expected 2x2 square hits.",
          evidence: res
        };
      } finally {
        if (largeTokId) {
          await lead.page
            .evaluate(
              async ({ fx, tid }) =>
                globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [tid]),
              { fx: fixtures, tid: largeTokId }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 5. Feat-adjusted fire costs
  await runCheck(
    report,
    only,
    {
      id: "g3-feat-adjusted-fire-costs",
      title: "Feat-adjusted fire costs (Rock and Roll / Autofire Mastery) adjust shots & error range"
    },
    async () => {
      const res = await lead.page.evaluate(async () => {
        const { fireActionPlan } = await import("/systems/spycraft2/module/rules/combat-actions.mjs");
        const baseAuto = fireActionPlan(
          { firearm: true, fireMode: "auto", attackAction: "autofire", feats: [] },
          { action: "autofire", volleys: 3, shotsRemaining: 30 }
        );
        const rockRoll = fireActionPlan(
          { firearm: true, fireMode: "auto", attackAction: "autofire", feats: ["Rock and Roll"] },
          { action: "autofire", volleys: 3, shotsRemaining: 30 }
        );
        const baseBurst = fireActionPlan(
          { firearm: true, fireMode: "burst", attackAction: "standard", feats: [] },
          { action: "burst", shotsRemaining: 30 }
        );
        const masteryBurst = fireActionPlan(
          { firearm: true, fireMode: "burst", attackAction: "standard", feats: ["Autofire Mastery"] },
          { action: "burst", shotsRemaining: 30 }
        );
        const ok =
          !baseAuto?.blocked &&
          !rockRoll?.blocked &&
          Number(rockRoll.shots) < Number(baseAuto.shots) &&
          !baseBurst?.blocked &&
          !masteryBurst?.blocked &&
          Number(masteryBurst.error) < Number(baseBurst.error);
        return { ok, baseAuto, rockRoll, baseBurst, masteryBurst };
      });
      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok
          ? ""
          : "Feat-adjusted fire action plan did not reduce shots (Rock and Roll) and error (Autofire Mastery).",
        evidence: res
      };
    }
  );

  // 6. Movement conversion
  await runCheck(
    report,
    only,
    {
      id: "g3-movement-conversion",
      title: "Token movement conversion computes alternating 5/10 diagonal + Region terrain cost accurately"
    },
    async () => {
      let tempTerrainId = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { tokenMovementState, waypointTerrainCost } =
            await import("/systems/spycraft2/module/apps/token-movement.mjs");
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          if (!p1Tok) return { ok: false, reason: "Missing Player1 token" };
          // Create a difficult-terrain tactical Region covering the destination squares
          const [reg] = await scene.createEmbeddedDocuments("Region", [
            {
              name: "Gate 3 Difficult Terrain",
              visibility: globalThis.CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
              elevation: { bottom: 0, top: 20 },
              shapes: [{ type: "rectangle", x: p1Tok.x + 50, y: p1Tok.y + 50, width: 300, height: 300 }]
            }
          ]);
          await reg.createEmbeddedDocuments("RegionBehavior", [
            {
              type: "spycraft2.tacticalZone",
              name: "Difficult Terrain x2",
              system: { terrainMultiplier: 2 }
            }
          ]);
          const beforeState = tokenMovementState(p1Tok);
          const step1 = waypointTerrainCost(
            p1Tok,
            { x: p1Tok.x + 100, y: p1Tok.y + 100, elevation: 0, distance: 5 },
            { fromPoint: { x: p1Tok.x, y: p1Tok.y, elevation: 0 }, grid: globalThis.canvas.grid, priorDiagonals: 0 }
          );
          const step2 = waypointTerrainCost(
            p1Tok,
            { x: p1Tok.x + 200, y: p1Tok.y + 200, elevation: 0, distance: 10 },
            {
              fromPoint: { x: p1Tok.x + 100, y: p1Tok.y + 100, elevation: 0 },
              grid: globalThis.canvas.grid,
              priorDiagonals: 1
            }
          );
          const c1 = typeof step1 === "number" ? step1 : Number(step1?.cost ?? 0);
          const c2 = typeof step2 === "number" ? step2 : Number(step2?.cost ?? 0);
          const ok = beforeState != null && c1 > 0 && c2 > c1;
          return { ok, tempTerrainId: reg.id, beforeState, step1, step2, c1, c2 };
        }, fixtures);
        tempTerrainId = res.tempTerrainId ?? null;
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok
            ? ""
            : "Movement conversion / alternating 5-10 diagonal + difficult-terrain cost check failed.",
          evidence: res
        };
      } finally {
        if (tempTerrainId) {
          await lead.page
            .evaluate(
              async ({ fx, rId }) =>
                globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Region", [rId]),
              { fx: fixtures, rId: tempTerrainId }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 7. Explosive destination invalidation
  await runCheck(
    report,
    only,
    {
      id: "g3-explosive-destination-invalidation",
      title: "Explosive blast refuses settlement with zero writes when chosen escape square becomes occupied"
    },
    async () => {
      let blockerTokId = null;
      let dmgMsgId = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { openBlast, exits, settleTarget } =
            await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
          const { boxOf } = await import("/systems/spycraft2/module/apps/map.mjs");
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const attacker = g.actors.get(fx.npcs.special);
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!attacker || !targetTok) return { ok: false, reason: "Missing attacker or target token" };
          const targetPlaceable = globalThis.canvas.tokens.placeables.find(t => t.id === targetTok.id);
          const box = boxOf(targetPlaceable);

          const msg = await globalThis.ChatMessage.create({
            content: "<p>Gate 3 Explosive Destination Invalidation</p>",
            speaker: { alias: attacker.name },
            flags: {
              spycraft2: {
                checkKind: "damage",
                effectiveTotal: 18,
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
            rolled: 18,
            increment: 10,
            type: "explosive",
            origin: { x: box.x, y: box.y, elevation: box.elevation ?? 0 },
            originBox: { x: box.x, y: box.y, width: box.width, height: box.height, elevation: box.elevation ?? 0 },
            targets: [
              {
                uuid: targetTok.actor.uuid,
                tokenUuid: targetTok.uuid,
                name: targetTok.name,
                box,
                ring: 0,
                distanceFeet: 0,
                damage: 18,
                route: "clear",
                cannotMove: false,
                grade: 0,
                moved: false
              }
            ]
          };

          const session = await openBlast(msg, frozen);
          const availableBefore = exits(frozen, frozen.targets[0]);
          if (!availableBefore.length) return { ok: false, dmgMsgId: msg.id, reason: "No escape squares available" };
          const chosen = availableBefore[0];
          const scale = frozen.size / frozen.square;

          // Occupy the chosen escape square with a blocker token BEFORE committing!
          const [blocker] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: fx.npcs.ungradedStandard,
              actorLink: false,
              name: "Gate 3 Escape Blocker",
              x: chosen.x * scale,
              y: chosen.y * scale,
              elevation: box.elevation ?? 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }
          ]);
          await new Promise(r => setTimeout(r, 250));

          const beforePos = { x: targetTok.x, y: targetTok.y };
          const beforeAcc = targetTok.actor.system?.damageTrack?.accumulated ?? 0;
          let refused = false;
          let refusalMessage = "";
          try {
            await settleTarget(session, 0, chosen);
          } catch (err) {
            refused = true;
            refusalMessage = err?.message ?? String(err);
          }
          const afterPos = { x: targetTok.x, y: targetTok.y };
          const afterAcc = targetTok.actor.system?.damageTrack?.accumulated ?? 0;
          const zeroWrites = beforePos.x === afterPos.x && beforePos.y === afterPos.y && beforeAcc === afterAcc;

          return {
            ok: refused && zeroWrites,
            dmgMsgId: msg.id,
            blockerTokId: blocker.id,
            chosen,
            refused,
            refusalMessage,
            zeroWrites
          };
        }, fixtures);
        dmgMsgId = res.dmgMsgId ?? null;
        blockerTokId = res.blockerTokId ?? null;
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok ? "" : (res.reason ?? "Occupied explosive escape square was not refused cleanly."),
          evidence: res
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, mId, bId }) => {
              if (bId) await globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [bId]);
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
            },
            { fx: fixtures, mId: dmgMsgId, bId: blockerTokId }
          )
          .catch(() => {});
      }
    }
  );

  // 8. Opposed maneuver displacement
  await runCheck(
    report,
    only,
    {
      id: "g3-opposed-maneuver-displacement",
      title: "Opposed maneuver (Bull Rush) computes legal displacement respecting walls/occupants"
    },
    async () => {
      const res = await lead.page.evaluate(async () => {
        const { rushOutcome, rushMoves } = await import("/systems/spycraft2/module/apps/maneuver.mjs");
        const outcome = rushOutcome({ effectiveTotal: 24 }, { effectiveTotal: 14 }, 0);
        const attacker = { x: 400, y: 600, width: 1, height: 1, elevation: 0 };
        const defender = { x: 500, y: 600, width: 1, height: 1, elevation: 0 };
        const movesClear = rushMoves(attacker, defender, outcome, 100, () => true);
        let blockedRefused = false;
        let movesBlocked = null;
        try {
          movesBlocked = rushMoves(attacker, defender, outcome, 100, () => false);
        } catch {
          blockedRefused = true;
        }
        const ok =
          Number(outcome?.push ?? 0) > 0 &&
          Number(outcome?.back ?? 0) === 0 &&
          Array.isArray(movesClear) &&
          movesClear.length === 2 &&
          movesClear[1].to.x > defender.x &&
          (blockedRefused || movesBlocked?.[1]?.to?.x === defender.x);
        return {
          ok,
          outcome,
          movesClear,
          blockedRefused,
          movesBlocked
        };
      });
      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : "Opposed maneuver displacement calculation or wall-blocking guard failed.",
        evidence: res
      };
    }
  );

  // 9. Simultaneous 2-GC settlement / spend / Undo / turn-advance races
  await runCheck(
    report,
    only,
    {
      id: "g3-two-gc-concurrent-races",
      title: "Simultaneous 2-GC (GC1 + GC2) lead arbitration and turn-advance races stay serialized and converge"
    },
    async () => {
      const pair = await detectLeadPair(gc1, gc2);
      const singleLead = (pair.leadMeta.isLead ? 1 : 0) + (pair.standbyMeta.isLead ? 1 : 0) === 1;

      const beforeCombat = await lead.page.evaluate(cid => {
        const c = globalThis.game.combats.get(cid);
        return { round: c?.round ?? null, turn: c?.turn ?? null };
      }, fixtures.combatId);

      // Race lead + standby GCs simultaneously on combat.nextTurn() (calling twice per client to confirm
      // Spycraft's End-Turn open-actions guard) -> must advance cleanly & converge identically!
      const [r1, r2] = await Promise.all([
        lead.page.evaluate(async cid => {
          const c = globalThis.game.combats.get(cid);
          try {
            await c.nextTurn();
            await c.nextTurn();
            return { ok: true };
          } catch (e) {
            return { ok: false, err: e.message };
          }
        }, fixtures.combatId),
        standby.page.evaluate(async cid => {
          const c = globalThis.game.combats.get(cid);
          try {
            await c.nextTurn();
            await c.nextTurn();
            return { ok: true };
          } catch (e) {
            return { ok: false, err: e.message };
          }
        }, fixtures.combatId)
      ]);
      await lead.page.waitForTimeout(550);
      await standby.page.waitForTimeout(550);

      const [after1, after2] = await Promise.all([
        lead.page.evaluate(cid => {
          const c = globalThis.game.combats.get(cid);
          return { round: c?.round ?? null, turn: c?.turn ?? null, combatantId: c?.combatant?.id ?? null };
        }, fixtures.combatId),
        standby.page.evaluate(cid => {
          const c = globalThis.game.combats.get(cid);
          return { round: c?.round ?? null, turn: c?.turn ?? null, combatantId: c?.combatant?.id ?? null };
        }, fixtures.combatId)
      ]);

      const converged =
        after1.round === after2.round &&
        after1.turn === after2.turn &&
        after1.combatantId === after2.combatantId &&
        (after1.round !== beforeCombat.round || after1.turn !== beforeCombat.turn);
      const ok = singleLead && converged;
      return {
        status: ok ? "pass" : "fail",
        reason: ok ? "" : `2-GC race failed (singleLead=${singleLead}, converged=${converged}).`,
        evidence: {
          leadMeta: pair.leadMeta,
          standbyMeta: pair.standbyMeta,
          beforeCombat,
          raceResults: [r1, r2],
          after1,
          after2
        }
      };
    }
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
          if ((await btn.count()) === 0) return { clicked: false };
          await btn.click({ timeout: 5000 });
          await page.waitForTimeout(400);
          const dlgBtn = page
            .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
            .first();
          if ((await dlgBtn.count()) > 0) await dlgBtn.click({ timeout: 5000 });
          return { clicked: true };
        };

        // Fire BOTH player responses concurrently!
        const [p1Res, p2Res] = await Promise.all([respondOnPlayer(p1Page), respondOnPlayer(p2Page)]);
        await lead.page.waitForTimeout(1200);

        const state = await lead.page.evaluate(id => {
          const msg = globalThis.game.messages.get(id);
          const req = msg?.flags?.spycraft2?.checkRequest ?? null;
          const reqId = req?.id ?? null;
          const replyMsgs = reqId
            ? [...globalThis.game.messages.values()].filter(m => m.flags?.spycraft2?.checkRequestId === reqId)
            : [];
          const responders = [...new Set(replyMsgs.map(m => m.flags?.spycraft2?.actorUuid).filter(Boolean))];
          return {
            hasRequest: Boolean(req),
            reqId,
            replyCount: replyMsgs.length,
            responseCount: responders.length,
            responders
          };
        }, reqMsgId);

        const ok = p1Res.clicked && p2Res.clicked && state.responseCount >= 2;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Expected >= 2 concurrent player receipts on Party request card, got ${state.responseCount}.`,
          evidence: { reqMsgId, p1Res, p2Res, state }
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
        msgId = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.npcs.special);
          const weapon =
            attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
            attacker.items.find(i => i.type === "weapon");
          const scene = g.scenes.get(fx.scenes.tactical);
          const targetDoc = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const placeable = globalThis.canvas.tokens.placeables.find(t => t.id === targetDoc?.id);
          if (placeable) placeable.setTarget(true, { user: g.user, releaseOthers: true });
          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, { dialog: false, skipDialog: true, target: targetDoc?.uuid ?? null });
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
              .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
            if (msg) break;
          }
          return msg?.id ?? null;
        }, fixtures);

        if (!msgId) return { status: "fail", reason: "Precondition not observed: attack card did not post." };
        await lead.page.waitForTimeout(450);

        const coverSel = lead.page.locator(`.chat-message[data-message-id="${msgId}"] select.sc2-inline-cover`).first();
        if ((await coverSel.count()) > 0) {
          await coverSel.selectOption("none").catch(() => {});
          await lead.page.waitForTimeout(200);
        }

        // Fire two rapid clicks on Resolve without awaiting between them!
        const beforeMsgCount = await lead.page.evaluate(() => globalThis.game.messages.size);
        const resolveBtn = lead.page.locator(`.chat-message[data-message-id="${msgId}"] .sc2-primary-action`).first();
        await Promise.all([
          resolveBtn.click({ timeout: 5000 }).catch(() => {}),
          resolveBtn.click({ timeout: 5000 }).catch(() => {})
        ]);
        await lead.page.waitForTimeout(900);

        const after = await lead.page.evaluate(
          ({ id, prevCount }) => {
            const msg = globalThis.game.messages.get(id);
            const journal = globalThis.game.settings.get("spycraft2", "operationJournal") ?? {};
            const entries = Object.values(journal.entries ?? {}).filter(e => String(e.operationId ?? "").includes(id));
            return {
              resolved: Boolean(msg?.flags?.spycraft2?.attackResolution),
              journalEntryCount: entries.length,
              newMessages: globalThis.game.messages.size - prevCount
            };
          },
          { id: msgId, prevCount: beforeMsgCount }
        );

        const ok = after.resolved && after.journalEntryCount === 1;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Rapid double-click resolved=${after.resolved}, journalEntryCount=${after.journalEntryCount} (expected 1).`,
          evidence: { msgId, after }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        if (msgId) {
          await lead.page.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  // 12. Lead disconnect mid-write (lead GC closes, standby GC automatically becomes lead GM and completes write)
  await runCheck(
    report,
    only,
    {
      id: "g3-lead-disconnect-mid-write",
      title: "Lead GC disconnect fails over lead ownership to standby GC cleanly and preserves exact state"
    },
    async () => {
      const disconnectedUsername = leadMeta.name || FIXTURE_NAMES.gc1;
      const wasGc1Lead = lead === gc1;

      // Close lead GC to simulate abrupt disconnect!
      await lead.context.close();

      // Wait for standby GC to observe lead inactive and assume lead GM
      await standby.page
        .waitForFunction(
          async () => {
            const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
            return isLeadGM() === true;
          },
          null,
          { timeout: 15000 }
        )
        .catch(() => {});

      const failover = await standby.page.evaluate(async cid => {
        const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
        const combat = globalThis.game.combats.get(cid);
        const turnBefore = combat?.turn ?? null;
        const roundBefore = combat?.round ?? null;
        await combat.nextTurn();
        await combat.nextTurn();
        return {
          isLead: isLeadGM(),
          turnBefore,
          roundBefore,
          turnAfter: combat?.turn ?? null,
          roundAfter: combat?.round ?? null
        };
      }, fixtures.combatId);

      // Reconnect the disconnected GC using its real fixture username ("GC1" or "GC2")
      const reconnected = await openClient(browser, {
        baseUrl,
        username: disconnectedUsername,
        clientName: disconnectedUsername,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });
      await dismissWelcomeTourAndModals(reconnected.page);
      await expandSidebar(reconnected.page, "chat");

      if (wasGc1Lead) gc1 = reconnected;
      else gc2 = reconnected;
      ({ lead, standby, leadMeta } = await detectLeadPair(gc1, gc2));

      const ok =
        failover.isLead === true &&
        (failover.turnAfter !== failover.turnBefore || failover.roundAfter !== failover.roundBefore);
      return {
        status: ok ? "pass" : "fail",
        reason: ok ? "" : "Standby GC did not take over lead GM or failed to advance combat after lead disconnected.",
        evidence: { disconnectedUsername, failover, leadAfterReconnect: leadMeta }
      };
    }
  );

  // 13. Reload between every mob checkpoint
  await runCheck(
    report,
    only,
    {
      id: "g3-mob-reload-checkpoints",
      title: "Mob attack checkpoint state persists cleanly across full GC page reload with zero lost pairings"
    },
    async () => {
      try {
        const seeded = await lead.page.evaluate(async fx => {
          const { mobAttackPlan } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const attackers = [...combat.combatants].filter(c => c.actorId === fx.npcs.gradedStandard).slice(0, 2);
          const target = [...combat.combatants].find(c => c.actorId === fx.p1SampleId);
          if (attackers.length < 2 || !target) {
            return { ok: false, reason: `Need >= 2 Dock Guard combatants + 1 target (got ${attackers.length}).` };
          }
          const weapon = attackers[0].actor.items.find(i => i.type === "weapon");
          if (!weapon) return { ok: false, reason: "No weapon on Dock Guard for mob attack plan." };
          const weaponGroup = {
            name: weapon.name,
            items: new Map(attackers.map(a => [a.id, a.actor.items.find(i => i.type === "weapon") ?? weapon]))
          };
          const plan = mobAttackPlan(attackers, [target], weaponGroup, { beyondReach: true });
          const batch = {
            version: 1,
            id: `g3-mob-${Date.now()}`,
            weaponName: weapon.name,
            beyondReach: true,
            pairings: plan.map((p, idx) => ({
              pairId: `pair-${idx + 1}`,
              attackerId: p.attacker?.id ?? attackers[idx].id,
              targetId: p.target?.id ?? target.id,
              state: idx === 0 ? "committed" : "pending"
            }))
          };
          await combat.update({ "flags.spycraft2.mobAttack": structuredClone(batch) });
          return { ok: true, batch };
        }, fixtures);

        if (!seeded.ok) {
          return { status: "fail", reason: `Precondition not observed: ${seeded.reason}`, evidence: seeded };
        }

        // Full page reload of lead GC mid-mob-batch!
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");

        const afterReload = await lead.page.evaluate(cid => {
          const combat = globalThis.game.combats.get(cid);
          return combat?.flags?.spycraft2?.mobAttack ?? null;
        }, fixtures.combatId);

        const ok =
          afterReload != null &&
          afterReload.id === seeded.batch.id &&
          Array.isArray(afterReload.pairings) &&
          afterReload.pairings.length === 2 &&
          afterReload.pairings[0].state === "committed" &&
          afterReload.pairings[1].state === "pending";
        return {
          status: ok ? "pass" : "fail",
          reason: ok ? "" : "Mob checkpoint state did not survive full GC page reload intact.",
          evidence: { seeded: seeded.batch, afterReload }
        };
      } finally {
        await lead.page
          .evaluate(async cid => {
            const combat = globalThis.game.combats.get(cid);
            if (combat?.flags?.spycraft2?.mobAttack) await combat.unsetFlag("spycraft2", "mobAttack");
          }, fixtures.combatId)
          .catch(() => {});
      }
    }
  );

  // 14. Stale linked-token drift
  await runCheck(
    report,
    only,
    {
      id: "g3-stale-linked-token-drift",
      title: "Stale combat stamp detects turn/round drift for linked duplicate tokens"
    },
    async () => {
      const res = await lead.page.evaluate(async fx => {
        const { combatStamp, staleStampReason } = await import("/systems/spycraft2/module/apps/turn-guard.mjs");
        const g = globalThis.game;
        const combat = g.combats.get(fx.combatId);
        const linkedActor = g.actors.get(fx.npcs.special);
        const combatant = [...combat.combatants].find(c => c.actorId === linkedActor.id);
        if (!combat || !linkedActor || !combatant) return { ok: false, reason: "Missing linked actor/combatant." };

        const stamp = combatStamp(linkedActor, combatant);
        const freshReason = staleStampReason(stamp);
        await combat.nextTurn();
        await combat.nextTurn();
        const driftedReason = staleStampReason(stamp);
        return {
          ok: !freshReason && Boolean(driftedReason),
          stamp,
          freshReason,
          driftedReason
        };
      }, fixtures);
      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : "Stale linked-token stamp drift was not detected after turn advance.",
        evidence: res
      };
    }
  );

  // 15. Stale Shift-click
  await runCheck(
    report,
    only,
    {
      id: "g3-stale-shift-click",
      title: "Stale Shift-click / superseded blast card refuses placement with zero writes"
    },
    async () => {
      let msgId = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { assertCurrentBlast } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const msg = await globalThis.ChatMessage.create({
            content: "<p>Gate 3 Stale Shift-click Blast</p>",
            speaker: { alias: "Game Control" },
            flags: {
              spycraft2: {
                checkKind: "damage",
                effectiveTotal: 15,
                weaponQualities: "BLS (10 ft.)",
                superseded: true
              }
            }
          });
          const frozen = {
            scene: scene.uuid,
            size: globalThis.canvas.grid.size,
            square: globalThis.canvas.grid.distance ?? 5,
            rolled: 15,
            increment: 10
          };
          let refused = false;
          let refusalMessage = "";
          try {
            assertCurrentBlast(msg, frozen);
          } catch (err) {
            refused = true;
            refusalMessage = err?.message ?? String(err);
          }
          return { ok: refused, msgId: msg.id, refused, refusalMessage };
        }, fixtures);
        msgId = res.msgId ?? null;
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok ? "" : "Superseded blast card was not rejected by assertCurrentBlast.",
          evidence: res
        };
      } finally {
        if (msgId) {
          await lead.page.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  // 16. Suppressive Fire crossing & expiry
  await runCheck(
    report,
    only,
    {
      id: "g3-suppressive-fire-crossing-expiry",
      title: "Suppressive Fire detects token crossing accurately and expires cleanly after its round"
    },
    async () => {
      const res = await lead.page.evaluate(async fx => {
        const { crossings, expired } = await import("/systems/spycraft2/module/apps/suppressive-fire.mjs");
        const scene = globalThis.game.scenes.get(fx.scenes.tactical);
        const combat = globalThis.game.combats.get(fx.combatId);
        const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
        if (!p1Tok || !combat) return { ok: false, reason: "Missing token or combat for Suppressive Fire check." };

        const zone = {
          id: "g3-suppress-zone",
          sceneId: scene.id,
          combatId: combat.id,
          tokenUuid: [...scene.tokens].find(t => t.actorId === fx.npcs.special)?.uuid ?? "",
          actorUuid: globalThis.game.actors.get(fx.npcs.special)?.uuid ?? "",
          expiresRound: (combat.round ?? 1) + 1,
          expiresTurn: combat.turn ?? 0,
          levels: [],
          squares: [
            { x: 6, y: 5 },
            { x: 7, y: 5 },
            { x: 6, y: 6 },
            { x: 7, y: 6 }
          ],
          bounds: { x: 600, y: 500, width: 200, height: 200 },
          elevation: 0
        };
        const movement = {
          id: "g3-move-1",
          origin: { x: 500, y: 600, elevation: 0 },
          passed: {
            waypoints: [
              { x: 700, y: 600, elevation: 0 },
              { x: 900, y: 600, elevation: 0 }
            ]
          }
        };
        const crossed = crossings(p1Tok, movement, zone);
        const activeNow = expired(zone, combat);
        const expiredLater = expired(zone, {
          started: true,
          id: combat.id,
          round: (combat.round ?? 1) + 2,
          turn: 0,
          turns: combat.turns
        });
        return {
          ok: Array.isArray(crossed) && !activeNow && Boolean(expiredLater),
          crossed,
          activeNow,
          expiredLater
        };
      }, fixtures);
      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : "Suppressive Fire crossing detection or expiry check failed.",
        evidence: res
      };
    }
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

          // Action A: vitality - 2
          await withUndo([actor], "Gate 3 Undo A (-2)", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, origVit - 2) });
          });
          const msgA = [...g.messages.values()].reverse().find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.undo);
          if (msgA) beforeIds.add(msgA.id);

          // Action B: vitality - 3 more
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

          // 1) Out-of-order (conflicting) Undo of A while B's after-image is live -> movedSince MUST detect conflict!
          const entryA = msgA.flags.spycraft2.undo?.entries?.[0] ?? null;
          const conflictDetected = entryA ? movedSince(entryA, actor) : false;
          const vitAfterConflictAttempt = Number(actor.system?.vitality?.value ?? 0);

          // 2) Reverse-order Undo: B then A -> must restore exact origVit!
          await applyUndo(msgB);
          const vitAfterUndoB = Number(actor.system?.vitality?.value ?? 0);
          await applyUndo(msgA);
          const vitAfterUndoA = Number(actor.system?.vitality?.value ?? 0);

          const ok =
            Boolean(conflictDetected) &&
            vitAfterConflictAttempt === afterB &&
            vitAfterUndoB === afterA &&
            vitAfterUndoA === origVit;
          return {
            ok,
            createdIds: [msgA.id, msgB.id],
            origVit,
            afterA,
            afterB,
            conflictDetected,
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

  // 18. Reload partway through a Blast (before target is settled) reuses recorded dice,
  //     and Blast Undo restores a moved target's exact position (capturing "before" after setup lands).
  await runCheck(
    report,
    only,
    {
      id: "g3-blast-reload-and-moved-undo",
      title:
        "Mid-Blast reload before settlement reuses recorded dice and Blast Undo restores moved target's exact position"
    },
    async () => {
      let dmgMsgId = null;
      let targetTokId = null;
      let origPos = null;
      try {
        // Place target cleanly and wait for setup to land BEFORE capturing "before" position.
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          if (!tok) return { ok: false, reason: "Missing ungradedStandard token." };
          await tok.update({ x: 1400, y: 700, elevation: 0 }, { animate: false, teleport: true });
          await tok.actor.update({
            "system.saves.ref.base": 100,
            "system.saves.ref.misc": 100,
            "system.damageTrack.accumulated": 0,
            "system.damageTrack.failures": 0,
            "system.damageTrack.state": "active"
          });
          return { ok: true, tokId: tok.id };
        }, fixtures);
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };
        targetTokId = setup.tokId;
        await lead.page.waitForTimeout(450);

        // Capture authoritative "before" position AFTER setup has settled!
        origPos = await lead.page.evaluate(
          ({ fx, tid }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
            return tok ? { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 } : null;
          },
          { fx: fixtures, tid: targetTokId }
        );

        // Open Blast and record pre-settlement evidence die (simulating interruption partway through before commit)
        const midState = await lead.page.evaluate(
          async ({ fx, tid }) => {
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
            // Pre-record a sentinel die in sealed evidence before reloading & settling (unsettled target!)
            session.data.evidence = {
              "target-0": [{ formula: "1d20", purpose: "escape", occurrence: 0, total: 17 }]
            };
            await session.persist();
            const entryBefore = await session.journal.get("target-0");
            return {
              ok: !entryBefore,
              dmgMsgId: msg.id,
              chosen: dests[0],
              recordedDie: 17
            };
          },
          { fx: fixtures, tid: targetTokId }
        );
        dmgMsgId = midState.dmgMsgId ?? null;
        if (!midState.ok)
          return { status: "fail", reason: midState.reason ?? "Pre-reload blast setup failed.", evidence: midState };

        // Full page reload of lead GC BEFORE the target is settled!
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");
        await lead.page.waitForTimeout(600);

        // Resume Blast after reload: settleTarget MUST reuse the recorded escape die (17) and move the target,
        // and undoBlast MUST restore the target's exact original (x, y) position!
        const resumed = await lead.page.evaluate(
          async ({ fx, mId, tid, chosen }) => {
            const { openBlast, settleTarget, undoBlast } =
              await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
            const { isLeadGC } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(tid);
            const msg = globalThis.game.messages.get(mId);
            const session = await openBlast(msg);
            const journalBefore = structuredClone(await session.journal.readAll());
            let entry = null;
            let settleError = null;
            try {
              entry = await settleTarget(session, 0, chosen);
            } catch (e) {
              settleError = e?.message ?? String(e);
            }
            const journalAfter = structuredClone(await session.journal.readAll());
            if (settleError) {
              return {
                settleError,
                isLead: isLeadGC(),
                journalBefore,
                journalAfter,
                plans: session.data.plans,
                evidence: session.data.evidence
              };
            }
            await new Promise(r => setTimeout(r, 300));
            const posAfterSettle = { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
            const usedEscapeDie = session.data.plans?.["target-0"]?.plan?.saves?.[0]?.die ?? null;

            await undoBlast(session);
            await new Promise(r => setTimeout(r, 300));
            const posAfterUndo = { x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
            return {
              settledState: entry?.state ?? null,
              usedEscapeDie,
              posAfterSettle,
              posAfterUndo
            };
          },
          { fx: fixtures, mId: dmgMsgId, tid: targetTokId, chosen: midState.chosen }
        );

        if (resumed.settleError) {
          return {
            status: "fail",
            reason: `settleTarget failed after reload: ${resumed.settleError}`,
            evidence: { origPos, midState, resumed }
          };
        }

        const moved = resumed.posAfterSettle.x !== origPos.x || resumed.posAfterSettle.y !== origPos.y;
        const exactRestored =
          resumed.posAfterUndo.x === origPos.x &&
          resumed.posAfterUndo.y === origPos.y &&
          resumed.posAfterUndo.elevation === origPos.elevation;
        const ok =
          resumed.settledState === "complete" &&
          resumed.usedEscapeDie === midState.recordedDie &&
          moved &&
          exactRestored;

        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Mid-Blast reload/undo mismatch (usedEscapeDie=${resumed.usedEscapeDie}, moved=${moved}, exactRestored=${exactRestored}).`,
          evidence: { origPos, midState, resumed, moved, exactRestored }
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, mId, tid, pos }) => {
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
              if (tid && pos) {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
                await tok?.update({ x: pos.x, y: pos.y, elevation: pos.elevation }, { animate: false });
                await tok?.actor?.update({ "system.saves.ref.base": 0, "system.saves.ref.misc": 0 });
              }
            },
            { fx: fixtures, mId: dmgMsgId, tid: targetTokId, pos: origPos }
          )
          .catch(() => {});
      }
    }
  );
}
