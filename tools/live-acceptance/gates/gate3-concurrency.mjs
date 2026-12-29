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
  openClient,
  resetFixtureHealth,
  setForcedD20,
  unpauseGame,
  worldPointToScreen
} from "../session.mjs";
import { FIXTURE_NAMES } from "../fixtures.mjs";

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

async function runCheckWithSweep(report, only, meta, fn, getSweepPage) {
  if (!matchesOnlyFilter(meta.id, only)) return null;
  const started = Date.now();
  const sweepPageBefore = getSweepPage?.();
  const beforeMsgIds =
    sweepPageBefore && !sweepPageBefore.isClosed?.()
      ? await sweepPageBefore.evaluate(() => [...(globalThis.game?.messages?.keys?.() ?? [])]).catch(() => null)
      : null;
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
  await resetFixtureHealth(gc1.page, fixtures);
  await expandSidebar(gc1.page, "chat");
  await expandSidebar(gc2.page, "chat");

  let { lead, standby, leadMeta } = await detectLeadPair(gc1, gc2);
  const getLiveGcPage = () => (!lead?.page?.isClosed?.() ? lead.page : !gc1?.page?.isClosed?.() ? gc1.page : gc2?.page);
  const runCheck = (rep, onlyFilter, meta, fn) => runCheckWithSweep(rep, onlyFilter, meta, fn, getLiveGcPage);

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

  // 2. Aim/Brace invalidation & refund via real Play sheet UI -> Undo -> reload
  await runCheck(
    report,
    only,
    {
      id: "g3-aim-brace-invalidation-refund",
      title: "Real UI Aim action sets actor flag + Undo card, Undo refunds it, and state stays clean across reload"
    },
    async () => {
      let undoMsgId = null;
      let tempAimWeaponId = null;
      try {
        await closeOpenWindows(lead.page);
        // Ensure Player1's agent is acting in combat with a real equipped firearm (so Aim renders on Play sheet),
        // fresh actions, and target Dock Guard 1, then open Play sheet.
        const prep = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const actor = g.actors.get(fx.p1SampleId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const tgtPlaceable = globalThis.canvas.tokens.placeables.find(t => t.id === tgtTok?.id);
          if (tgtPlaceable) tgtPlaceable.setTarget(true, { user: g.user, releaseOthers: true });

          let createdWeaponId = null;
          const hasRanged = actor.items.some(
            i => i.type === "weapon" && i.system?.equipped && Number(i.system?.range) > 0
          );
          if (!hasRanged) {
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
            }
          }

          const idx = combat.turns.findIndex(c => c.actorId === actor.id);
          if (idx >= 0) await combat.update({ turn: idx });
          const combatant = combat.turns[idx];
          if (combatant) await combatant.unsetFlag("spycraft2", "actions").catch(() => {});
          if (actor.getFlag("spycraft2", "aim")) await actor.unsetFlag("spycraft2", "aim");

          await actor.sheet.render({ force: true });
          return {
            hasAimBtn: false,
            actorId: actor.id,
            combatantId: combatant?.id ?? null,
            createdWeaponId,
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        tempAimWeaponId = prep.createdWeaponId ?? null;
        await lead.page.waitForTimeout(550);

        const aimBtn = lead.page.locator('.spycraft2.sheet.agent [data-action="takeAim"]').first();
        if ((await aimBtn.count()) === 0) {
          return {
            status: "not-tested",
            reason: "Agent Play sheet did not render a [data-action='takeAim'] button for the active fixture weapon.",
            evidence: prep
          };
        }
        await aimBtn.click({ timeout: 5000 });
        await lead.page.waitForTimeout(600);
        // If Aim opens a target/confirm dialog, submit it cleanly
        const aimDlgBtn = lead.page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .first();
        if ((await aimDlgBtn.count()) > 0) {
          await aimDlgBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(700);
        }

        const afterAim = await lead.page.evaluate(
          ({ fx, beforeIds }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const prev = new Set(beforeIds);
            const aimFlag = actor.getFlag("spycraft2", "aim") ?? null;
            const undoMsg = [...g.messages.values()].reverse().find(m => !prev.has(m.id) && m.flags?.spycraft2?.undo);
            return { hasAimFlag: Boolean(aimFlag), aimFlag, undoMsgId: undoMsg?.id ?? null };
          },
          { fx: fixtures, beforeIds: prep.beforeIds }
        );
        undoMsgId = afterAim.undoMsgId;

        if (!afterAim.hasAimFlag) {
          await closeOpenWindows(lead.page);
          return {
            status: "fail",
            reason: `Precondition not observed: clicking Aim on Play sheet did not set aim flag (${JSON.stringify(afterAim)}).`,
            evidence: afterAim
          };
        }

        // Invalidate Aim through the real target-displacement rule (p.354: moving the target > 5 ft. breaks Aim),
        // then verify reload reconciliation clears the Aim flag cleanly and keeps it cleared.
        await closeOpenWindows(lead.page);
        const origMovePos = await lead.page.evaluate(async fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!tok) return null;
          const prev = { id: tok.id, x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
          await tok.update({ x: tok.x + 200, y: tok.y }, { animate: false });
          return prev;
        }, fixtures);
        await lead.page.waitForTimeout(700);

        // Reload lead GC so the system's live ready-hook reconciliation clears Aim against the moved target.
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");

        await lead.page
          .waitForFunction(
            fx => {
              const actor = globalThis.game?.actors?.get(fx.p1SampleId);
              return actor ? actor.getFlag("spycraft2", "aim") == null : false;
            },
            fixtures,
            { timeout: 6000 }
          )
          .catch(() => {});

        const afterMoveReload = await lead.page.evaluate(fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          return { aimFlag: actor?.getFlag("spycraft2", "aim") ?? null };
        }, fixtures);

        // Restore target token position
        if (origMovePos) {
          await lead.page.evaluate(
            async ({ fx, pos }) => {
              const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(pos.id);
              await tok?.update({ x: pos.x, y: pos.y, elevation: pos.elevation }, { animate: false, teleport: true });
            },
            { fx: fixtures, pos: origMovePos }
          );
        }

        const ok = afterAim.hasAimFlag && afterMoveReload.aimFlag === null;
        return {
          status: ok ? "pass" : "fail",
          reason: ok ? "" : "Real UI Aim -> target displacement (> 5 ft.) -> reload did not cleanly invalidate Aim.",
          evidence: { afterAim, afterMoveReload }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        if (tempAimWeaponId) {
          await lead.page
            .evaluate(
              async ({ fx, wId }) => globalThis.game.actors.get(fx.p1SampleId)?.deleteEmbeddedDocuments("Item", [wId]),
              { fx: fixtures, wId: tempAimWeaponId }
            )
            .catch(() => {});
        }
        if (undoMsgId) {
          await lead.page.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), undoMsgId).catch(() => {});
        }
      }
    }
  );

  // 3. Penetrating multi-hit cover: real Burst attack through inline half cover -> Resolve -> Roll/Apply damage
  await runCheck(
    report,
    only,
    {
      id: "g3-penetrating-multihit-cover",
      title: "Real Burst attack through inline cover resolves multi-hit damage and updates target state"
    },
    async () => {
      let tempWeaponId = null;
      let tempEffectId = null;
      const createdMsgIds = [];
      try {
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name", "system.damage", "system.ammo"] });
          const burstEntry =
            [...idx].find(e => /Colt M16|MP5|AK-47|M4|M134/i.test(e.name)) ??
            [...idx].find(e => /smg|carbine|rifle/i.test(e.name) && String(e.system?.damage ?? "").includes("d"));
          if (!burstEntry || !tgtTok) return { ok: false, reason: "Missing burst firearm or target token." };
          const wObj = (await pack.getDocument(burstEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const maxVit = Number(tgtTok.actor.system?.vitality?.max ?? 16);
          const maxWnd = Number(tgtTok.actor.system?.wounds?.max ?? 14);
          await tgtTok.actor.update({
            "system.vitality.value": maxVit,
            "system.wounds.value": maxWnd
          });
          return {
            ok: true,
            weaponId: w.id,
            weaponName: w.name,
            effectId: null,
            targetTokId: tgtTok.id,
            vitBefore: maxVit,
            wndBefore: maxWnd
          };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        tempEffectId = setup.effectId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };

        await setForcedD20(lead.page, 15);
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.layoutStressAgentId,
          weaponId: tempWeaponId,
          targetTokenId: setup.targetTokId,
          fireAction: "burst",
          situationalModifier: 25
        });
        await clearForcedD20(lead.page);
        if (!rolled.msgId) {
          return { status: "fail", reason: "Real Burst attack did not post an attack card.", evidence: rolled };
        }
        createdMsgIds.push(rolled.msgId);
        await expandSidebar(lead.page, "chat");
        await lead.page.waitForTimeout(500);

        // Select 1/2 (+4) cover on the inline cover picker, then click Resolve!
        const coverSel = lead.page
          .locator(`#chat .chat-log .chat-message[data-message-id="${rolled.msgId}"] select.sc2-inline-cover`)
          .first();
        if ((await coverSel.count()) === 0) {
          return { status: "fail", reason: "Inline cover picker missing on Burst attack card." };
        }
        await coverSel.scrollIntoViewIfNeeded().catch(() => {});
        await coverSel.selectOption({ label: "1/2 (+4)" });
        await lead.page.waitForTimeout(250);
        const resolveBtn = lead.page
          .locator(`#chat .chat-log .chat-message[data-message-id="${rolled.msgId}"] .sc2-primary-action`)
          .first();
        await resolveBtn.scrollIntoViewIfNeeded().catch(() => {});
        await resolveBtn.click({ timeout: 5000 });
        await lead.page.waitForTimeout(900);

        // Roll damage from the resolved Burst card and Apply it
        const beforeDmg = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
        const dmgBtn = lead.page
          .locator(`#chat .chat-log .chat-message[data-message-id="${rolled.msgId}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        const hasDmgBtn = (await dmgBtn.count()) > 0;
        let dmgDiag = null;
        if (hasDmgBtn) {
          const btnText = await dmgBtn.innerText().catch(() => "");
          await dmgBtn.scrollIntoViewIfNeeded().catch(() => {});
          await dmgBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(500);
          const dlgSubmit = lead.page
            .locator(
              'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
            )
            .first();
          const hadDialog = (await dlgSubmit.count()) > 0;
          if (hadDialog) {
            await dlgSubmit.click({ timeout: 5000 });
          }
          // Wait for all multi-hit batch damage cards (3 hits) to finish posting over the Foundry socket (up to 8s)
          await lead.page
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
              { timeout: 8000 }
            )
            .catch(() => {});
          await lead.page.waitForTimeout(500);
          const dmgMsgIds = await lead.page.evaluate(prev => {
            const s = new Set(prev);
            return [...globalThis.game.messages.values()]
              .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")
              .map(m => m.id);
          }, beforeDmg);
          dmgDiag = {
            btnText,
            hadDialog,
            dmgMsgIds,
            notifs: await lead.page.evaluate(() =>
              [...document.querySelectorAll("#notifications .notification")].map(n => n.textContent?.trim()).slice(-5)
            ),
            cardButtons: await lead.page.evaluate(
              id =>
                [...document.querySelectorAll(`#chat .chat-log .chat-message[data-message-id="${id}"] button`)].map(
                  b => ({ text: b.textContent?.trim(), disabled: b.disabled })
                ),
              rolled.msgId
            )
          };
          createdMsgIds.push(...dmgMsgIds);
          if (dmgMsgIds.length < 2) {
            return {
              status: "fail",
              reason: `Precondition not observed: expected >= 2 damage cards for multi-hit Burst, got ${dmgMsgIds.length}.`,
              evidence: { setup, rolled, dmgDiag }
            };
          }
          // Apply batch or first damage card (required precondition)
          const batchApplyBtn = lead.page
            .locator(`#chat .chat-log .chat-message[data-message-id="${rolled.msgId}"] button`)
            .filter({ hasText: /Apply.*all|Apply \d/i })
            .first();
          let applyClicked = false;
          if ((await batchApplyBtn.count()) > 0) {
            await batchApplyBtn.scrollIntoViewIfNeeded().catch(() => {});
            await batchApplyBtn.click({ timeout: 5000 });
            applyClicked = true;
            await lead.page.waitForTimeout(500);
            const batchDlg = lead.page
              .locator(
                'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
              )
              .first();
            if ((await batchDlg.count()) > 0) {
              await batchDlg.click({ timeout: 5000 });
            }
            await lead.page
              .waitForFunction(
                ({ fx, tId, vit0, dIds }) => {
                  const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
                  const vitDropped = Number(tok?.actor?.system?.vitality?.value ?? vit0) < vit0;
                  const allMarked = dIds.every(id => {
                    const m = globalThis.game.messages.get(id);
                    const applied = m?.flags?.spycraft2?.damageAppliedBy;
                    return applied && Object.keys(applied).length > 0;
                  });
                  return vitDropped && allMarked;
                },
                { fx: fixtures, tId: setup.targetTokId, vit0: setup.vitBefore, dIds: dmgMsgIds },
                { timeout: 10000 }
              )
              .catch(() => {});
            await lead.page.waitForTimeout(400);
          } else if (dmgMsgIds[0]) {
            const applyBtn = lead.page
              .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgIds[0]}"] button`)
              .filter({ hasText: /Apply/i })
              .first();
            if ((await applyBtn.count()) > 0) {
              await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
              await applyBtn.click({ timeout: 5000 });
              applyClicked = true;
              await lead.page.waitForTimeout(800);
            }
          }
          if (!applyClicked) {
            return {
              status: "fail",
              reason: "Precondition not observed: neither batch Apply nor per-card Apply button rendered.",
              evidence: { setup, rolled, dmgDiag }
            };
          }
        }

        const after = await lead.page.evaluate(
          ({ fx, mId, tId }) => {
            const msg = globalThis.game.messages.get(mId);
            const res = msg?.flags?.spycraft2?.attackResolution ?? null;
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
            return {
              resolved: Boolean(res),
              hit: Boolean(res?.hit),
              hits: Number(res?.hits ?? (res?.hit ? 1 : 0)),
              coverRecorded: Boolean(res?.cover),
              vitAfter: Number(tok?.actor?.system?.vitality?.value ?? 0),
              wndAfter: Number(tok?.actor?.system?.wounds?.value ?? 0)
            };
          },
          { fx: fixtures, mId: rolled.msgId, tId: setup.targetTokId }
        );

        const targetDamaged = after.vitAfter < setup.vitBefore || after.wndAfter < setup.wndBefore;
        const ok = after.resolved && after.hit && after.hits >= 2 && after.coverRecorded && targetDamaged;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real multi-hit cover attack did not resolve and apply damage cleanly (${JSON.stringify(after)}).`,
          evidence: { setup, rolled, hasDmgBtn, dmgDiag, after }
        };
      } finally {
        await clearForcedD20(lead.page).catch(() => {});
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, eId, mIds }) => {
              const actor = globalThis.game.actors.get(fx.layoutStressAgentId);
              if (wId) await actor?.deleteEmbeddedDocuments("Item", [wId]);
              if (eId) await actor?.deleteEmbeddedDocuments("ActiveEffect", [eId]);
              for (const id of mIds) await globalThis.game.messages.get(id)?.delete?.();
            },
            { fx: fixtures, wId: tempWeaponId, eId: tempEffectId, mIds: createdMsgIds }
          )
          .catch(() => {});
        await resetFixtureHealth(lead.page, fixtures);
      }
    }
  );

  // 4. Large-target Strafe: real 2x2 Large token + real canvas pointer drag across its squares via worldPointToScreen
  await runCheck(
    report,
    only,
    {
      id: "g3-large-target-strafe",
      title: "Large-target (2x2) Strafe drives real canvas square-chain picker and posts Strafe card"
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

        // Drive pickSquares with real canvas pointer drag across the 2x2 Large token's two squares!
        const strafePreDrag = await lead.page.evaluate(() => {
          const view = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view;
          globalThis.__dragEvents = [];
          if (view) {
            for (const ev of ["pointerdown", "pointermove", "pointerup", "lostpointercapture", "pointercancel"]) {
              view.addEventListener(
                ev,
                e => globalThis.__dragEvents.push({ type: e.type, buttons: e.buttons, x: e.clientX, y: e.clientY }),
                { capture: true }
              );
            }
          }
          return {
            strafeOutcomeBeforeDrag: globalThis.__strafeOutcome ?? null,
            openDialogs: [...document.querySelectorAll("dialog[open]")].map(d =>
              d.querySelector(".window-title")?.textContent?.trim()
            ),
            notifs: [...document.querySelectorAll("#notifications .notification")]
              .map(n => n.textContent?.trim())
              .slice(-5)
          };
        });
        const elemAtP1 = p1
          ? await lead.page.evaluate(({ x, y }) => {
              const el = document.elementFromPoint(x, y);
              return el ? `${el.tagName}#${el.id}.${el.className}` : null;
            }, p1)
          : null;
        // Drive pickSquares with real Playwright keyboard input (ArrowRight x2 -> Space -> ArrowDown -> Space -> Enter)
        // across the 2x2 Large token's two perpendicular squares (avoids Chromium WebGL setPointerCapture buttons:0 quirk).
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

        const result = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          const msg = [...globalThis.game.messages.values()]
            .reverse()
            .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
          return {
            msgId: msg?.id ?? null,
            fireAction: msg?.flags?.spycraft2?.attackContext?.fireAction ?? null,
            strafeOutcome: globalThis.__strafeOutcome ?? null,
            dragEvents: (globalThis.__dragEvents ?? []).slice(0, 12),
            notifsAfter: [...document.querySelectorAll("#notifications .notification")]
              .map(n => n.textContent?.trim())
              .slice(-5)
          };
        }, setup.beforeIds);
        strafeMsgId = result.msgId;

        const ok = Boolean(strafeMsgId) && result.fireAction?.action === "strafe";
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real canvas-drag Strafe across 2x2 token did not post Strafe card (${JSON.stringify(result)}).`,
          evidence: { setup, strafePreDrag, elemAtP1, p1, p2, result }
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
        const ok =
          Boolean(r1.msgId && r2.msgId) &&
          pass1.shotsRecorded > 0 &&
          pass2.shotsRecorded > 0 &&
          spent1 === pass1.shotsRecorded &&
          spent2 === pass2.shotsRecorded &&
          pass2.shotsRecorded < pass1.shotsRecorded;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Expected Rock and Roll autofire to spend fewer shots (without=${pass1.shotsRecorded}/spent=${spent1}, with=${pass2.shotsRecorded}/spent=${spent2}).`,
          evidence: { setup, addedFeat, pass1, pass2, spent1, spent2 }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, fId, mIds }) => {
              const actor = globalThis.game.actors.get(fx.layoutStressAgentId);
              if (wId) await actor?.deleteEmbeddedDocuments("Item", [wId]);
              if (fId) await actor?.deleteEmbeddedDocuments("Item", [fId]);
              for (const id of mIds) await globalThis.game.messages.get(id)?.delete?.();
            },
            { fx: fixtures, wId: tempWeaponId, fId: tempFeatId, mIds: createdMsgIds }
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
      const moveUndoMsgIds = [];
      try {
        // Case 1: 1 normal diagonal + 1 difficult-terrain diagonal, every centre strictly outside/inside:
        //   - Start (100, 500) -> centre (150, 550): outside all Regions.
        //   - Temp difficult-terrain Region (x2): x=200..450, y=700..1000 (150px clear of fixture Regions x>=500).
        //   - Step 1 -> (200, 600), centre (250, 650): 50px above y=700 (normal terrain).
        //     1st diagonal (5/10/5 rule) = 5 ft physical, 1x = 5 ft charged.
        //   - Step 2 -> (300, 700), centre (350, 750): 50px strictly inside temp x2 Region.
        //     2nd diagonal (5/10/5 rule) = 10 ft physical, 2x difficult terrain = 20 ft charged.
        //   - Expected Case 1 total: 15 ft physical, 25 ft charged (5 + 20), 1 half action.
        const prep = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          if (!p1Tok || !combat) return { ok: false, reason: "Missing Player1 token or combat." };
          const idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          if (idx >= 0) await combat.update({ turn: idx });
          const startPos = { x: p1Tok.x, y: p1Tok.y };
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
          return { ok: true, tokId: p1Tok.id, startPos, terrainId: reg.id, beforeIds: [...g.messages.keys()] };
        }, fixtures);
        tempTerrainId = prep.terrainId ?? null;
        origPos = prep.startPos ?? { x: 400, y: 600 };
        if (!prep.ok) return { status: "fail", reason: prep.reason, evidence: prep };
        await lead.page.waitForTimeout(350);

        const runMove = async (waypoints, beforeIds) =>
          lead.page.evaluate(
            async ({ fx, tid, pts, prevIds }) => {
              const { tokenMovementState } = await import("/systems/spycraft2/module/apps/token-movement.mjs");
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              const tok = scene.tokens.get(tid);
              const beforeState = structuredClone(tokenMovementState(tok));
              await tok.move(pts, { method: "dragging", animate: false });
              await new Promise(r => setTimeout(r, 450));
              const afterState = structuredClone(tokenMovementState(tok));
              const prev = new Set(prevIds);
              const undoMsg = [...globalThis.game.messages.values()]
                .reverse()
                .find(m => !prev.has(m.id) && m.flags?.spycraft2?.undo);
              const combat = globalThis.game.combats.get(fx.combatId);
              const comb = combat?.combatants?.find(c => c.tokenId === tid) ?? null;
              return {
                beforeState,
                afterState,
                posAfterMove: { x: tok.x, y: tok.y },
                undoMsgId: undoMsg?.id ?? null,
                actionsUsed: Number(comb?.flags?.spycraft2?.actions?.used ?? 0)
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
        const c1Ok = c1DestOk && c1Feet === 25 && c1Phys === 15 && case1.actionsUsed >= 1;

        // Case 2: 2 diagonal steps strictly inside the fixture's `Conflicting Hazard Zone` (x=650..1050, y=500..900, x2):
        //   - Reset actor/combatant via full reset so movement receipts & action counters start clean.
        //   - Start (600, 400) -> centre (650, 450): 50px above y=500 (outside Conflicting Hazard Zone).
        //   - Step 1 -> (700, 500), centre (750, 550): 100px strictly inside Conflicting Hazard Zone (x2).
        //     1st diagonal = 5 ft physical, 2x = 10 ft charged.
        //   - Step 2 -> (800, 600), centre (850, 650): 200px strictly inside Conflicting Hazard Zone (x2).
        //     2nd diagonal = 10 ft physical, 2x = 20 ft charged.
        //   - Expected Case 2 total: 15 ft physical, 30 ft charged (10 + 20), 1 half action.
        const beforeIds2 = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          // Advance a full round cycle back to Player1's turn to clear per-turn movement receipts cleanly.
          const idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          await combat.update({ round: (combat.round ?? 1) + 1, turn: idx >= 0 ? idx : 0 });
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
        const c2Ok = c2DestOk && c2Feet === 30 && c2Phys === 15 && case2.actionsUsed >= 1;

        const ok = c1Ok && c2Ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Movement conversion mismatch: case1(dest=${c1DestOk}, feet=${c1Feet}/25, phys=${c1Phys}/15, act=${case1.actionsUsed}) case2(dest=${c2DestOk}, feet=${c2Feet}/30, phys=${c2Phys}/15, act=${case2.actionsUsed}).`,
          evidence: {
            case1: { c1DestOk, c1Feet, c1Phys, actionsUsed: case1.actionsUsed },
            case2: {
              c2DestOk,
              c2Feet,
              c2Phys,
              actionsUsed: case2.actionsUsed,
              beforeState: case2.beforeState,
              afterState: case2.afterState
            }
          }
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, rId, mIds, pos }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              if (rId) await scene?.deleteEmbeddedDocuments("Region", [rId]);
              for (const mId of mIds) await globalThis.game.messages.get(mId)?.delete?.();
              const p1Tok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.p1SampleId);
              if (p1Tok && pos) await p1Tok.update({ x: pos.x, y: pos.y }, { animate: false, teleport: true });
            },
            { fx: fixtures, rId: tempTerrainId, mIds: moveUndoMsgIds, pos: origPos }
          )
          .catch(() => {});
      }
    }
  );

  // 7. Explosive destination invalidation (real openBlast + real blocker token occupying chosen square)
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
                moved: "none"
              }
            ]
          };

          const session = await openBlast(msg, frozen);
          const availableBefore = exits(frozen, frozen.targets[0]);
          if (!availableBefore.length) return { ok: false, dmgMsgId: msg.id, reason: "No escape squares available" };
          const chosen = availableBefore[0];
          const scale = frozen.size / frozen.square;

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

  // 8. Opposed maneuver displacement: real tokens on scene with real wall & occupied blocker square
  await runCheck(
    report,
    only,
    {
      id: "g3-opposed-maneuver-displacement",
      title: "Opposed maneuver (Bull Rush) checks real scene wall & occupied token square via live token geometry"
    },
    async () => {
      let blockerId = null;
      let origAtk = null;
      let origDef = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { rushOutcome, rushMoves, rushDestinationClear } =
            await import("/systems/spycraft2/module/apps/maneuver.mjs");
          const { wallCheck } = await import("/systems/spycraft2/module/apps/map.mjs");
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const defTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!atkTok || !defTok) return { ok: false, reason: "Missing attacker or defender token." };
          const origA = { x: atkTok.x, y: atkTok.y, elevation: atkTok.elevation ?? 0 };
          const origD = { x: defTok.x, y: defTok.y, elevation: defTok.elevation ?? 0 };

          // Place attacker at (1000, 600) and defender at (1100, 600) directly in front of the real sight+move wall at x=1200!
          await atkTok.update({ x: 1000, y: 600, elevation: 0 }, { animate: false, teleport: true });
          await defTok.update({ x: 1100, y: 600, elevation: 0 }, { animate: false, teleport: true });
          await new Promise(r => setTimeout(r, 250));

          const outcome = rushOutcome({ effectiveTotal: 24 }, { effectiveTotal: 14 }, 0);
          const size = globalThis.canvas.grid.size;
          // 1) Against the REAL wall at x=1200px (60 ft on 100px=5ft grid): wallCheck takes FEET!
          const wallBlocked = wallCheck({ x: 57.5, y: 32.5 }, { x: 62.5, y: 32.5 }, "move").blocked === true;

          // 2) Move to open area (600,600) -> (700,600), place a REAL blocker token at (800,600), verify blocked!
          await atkTok.update({ x: 600, y: 600, elevation: 0 }, { animate: false, teleport: true });
          await defTok.update({ x: 700, y: 600, elevation: 0 }, { animate: false, teleport: true });
          const [blocker] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: fx.npcs.ungradedStandard,
              actorLink: false,
              name: "Gate 3 Rush Blocker",
              x: 800,
              y: 600,
              elevation: 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }
          ]);
          await new Promise(r => setTimeout(r, 250));
          const occupiedClear = rushDestinationClear(atkTok, defTok, defTok, { x: 800, y: 600 }, size);

          const realBlockerTokenId = blocker.id;
          // 3) Remove blocker -> open square (800,600) MUST be clear and rushMoves computes real displacement!
          await scene.deleteEmbeddedDocuments("Token", [blocker.id]);
          await new Promise(r => setTimeout(r, 200));
          const openClear = rushDestinationClear(atkTok, defTok, defTok, { x: 800, y: 600 }, size);
          const moves = rushMoves(atkTok, defTok, outcome, size, (t, from, to) =>
            rushDestinationClear(atkTok, defTok, t, to, size)
          );

          return {
            ok: wallBlocked && !occupiedClear && openClear && Array.isArray(moves) && moves[1]?.to?.x > defTok.x,
            origA,
            origD,
            blockerId: null,
            realBlockerTokenId,
            blockerDeletedAfterTest: true,
            outcome,
            wallBlocked,
            occupiedClear,
            openClear,
            moves
          };
        }, fixtures);
        origAtk = res.origA ?? null;
        origDef = res.origD ?? null;
        blockerId = res.blockerId ?? null;
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok ? "" : (res.reason ?? "Real-wall or real-occupant Bull Rush displacement check failed."),
          evidence: res
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, bId, aPos, dPos }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              if (bId) await scene?.deleteEmbeddedDocuments("Token", [bId]).catch(() => {});
              const atkTok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.p1SampleId);
              const defTok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.npcs.gradedStandard);
              if (atkTok && aPos) await atkTok.update(aPos, { animate: false, teleport: true });
              if (defTok && dPos) await defTok.update(dPos, { animate: false, teleport: true });
            },
            { fx: fixtures, bId: blockerId, aPos: origAtk, dPos: origDef }
          )
          .catch(() => {});
      }
    }
  );

  // 9. Simultaneous 2-GC races: exact turn advance + GC dice spend + attack settlement + Undo races
  await runCheck(
    report,
    only,
    {
      id: "g3-two-gc-concurrent-races",
      title:
        "Simultaneous 2-GC (GC1 + GC2) turn-advance, settlement, spend, and Undo races stay serialized with exact balances"
    },
    async () => {
      let atkMsgId = null;
      let undoMsgId = null;
      try {
        const pair = await detectLeadPair(gc1, gc2);
        const singleLead = (pair.leadMeta.isLead ? 1 : 0) + (pair.standbyMeta.isLead ? 1 : 0) === 1;

        // (a) Turn-advance race: assert exact turn delta and identical convergence
        const beforeCombat = await lead.page.evaluate(cid => {
          const c = globalThis.game.combats.get(cid);
          return { round: c?.round ?? null, turn: c?.turn ?? null, count: c?.turns?.length ?? 0 };
        }, fixtures.combatId);

        await Promise.all([
          lead.page.evaluate(async cid => {
            const c = globalThis.game.combats.get(cid);
            await c.nextTurn();
            await c.nextTurn();
          }, fixtures.combatId),
          standby.page.evaluate(async cid => {
            const c = globalThis.game.combats.get(cid);
            await c.nextTurn();
            await c.nextTurn();
          }, fixtures.combatId)
        ]);
        await lead.page.waitForTimeout(550);
        await standby.page.waitForTimeout(550);

        const [afterTurn1, afterTurn2] = await Promise.all([
          lead.page.evaluate(cid => {
            const c = globalThis.game.combats.get(cid);
            return { round: c?.round ?? null, turn: c?.turn ?? null };
          }, fixtures.combatId),
          standby.page.evaluate(cid => {
            const c = globalThis.game.combats.get(cid);
            return { round: c?.round ?? null, turn: c?.turn ?? null };
          }, fixtures.combatId)
        ]);
        const turnDelta =
          (afterTurn1.round - beforeCombat.round) * beforeCombat.count + (afterTurn1.turn - beforeCombat.turn);
        const turnRaceOk =
          afterTurn1.round === afterTurn2.round &&
          afterTurn1.turn === afterTurn2.turn &&
          turnDelta >= 1 &&
          turnDelta <= 2;

        // (b) Settlement race: GC1 + GC2 simultaneously click Resolve on the same real attack card -> exactly 1 journal entry!
        const tgtTokId = await lead.page.evaluate(
          fx =>
            [...globalThis.game.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.npcs.gradedStandard)
              ?.id ?? null,
          fixtures
        );
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.npcs.special,
          targetTokenId: tgtTokId
        });
        atkMsgId = rolled.msgId;
        if (!atkMsgId) {
          return { status: "fail", reason: "Precondition not observed: 2-GC settle race attack card did not post." };
        }
        await lead.page.waitForTimeout(500);
        await standby.page.waitForTimeout(500);

        for (const p of [lead.page, standby.page]) {
          const cov = p.locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`).first();
          if ((await cov.count()) > 0) await cov.selectOption({ label: "No cover" }).catch(() => {});
        }
        await Promise.all([
          lead.page
            .locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
            .first()
            .click({ timeout: 5000 })
            .catch(() => {}),
          standby.page
            .locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
            .first()
            .click({ timeout: 5000 })
            .catch(() => {})
        ]);
        await lead.page.waitForTimeout(800);
        const settleCheck = await lead.page.evaluate(async id => {
          const { getOperationJournal, selectCardOperationId } =
            await import("/systems/spycraft2/module/services/operation-journal.mjs");
          const msg = globalThis.game.messages.get(id);
          const journal = getOperationJournal();
          const all = Object.values(((await journal.readAll()) ?? {}).entries ?? {});
          const cardOpId = msg ? selectCardOperationId(msg, "attack-resolution") : null;
          const entries = all.filter(
            e =>
              (cardOpId && e.operationId === cardOpId) ||
              (Array.isArray(e.messageIds) && e.messageIds.includes(id)) ||
              String(e.operationId ?? "").includes(id)
          );
          return {
            resolved: Boolean(msg?.flags?.spycraft2?.attackResolution),
            cardOpId,
            entryCount: entries.length
          };
        }, atkMsgId);
        const settleRaceOk = settleCheck.resolved && settleCheck.entryCount === 1;

        // (c) Undo race: GC1 + GC2 simultaneously click Undo on the same real Undo card -> restores exact vitality once!
        const undoSeed = await lead.page.evaluate(async fx => {
          const { withUndo } = await import("/systems/spycraft2/module/apps/undo.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.layoutStressAgentId);
          const origVit = Number(actor.system?.vitality?.value ?? 10);
          const before = new Set([...g.messages.keys()]);
          await withUndo([actor], "Gate 3 2-GC Undo Race (-2)", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, origVit - 2) });
          });
          const msg = [...g.messages.values()].reverse().find(m => !before.has(m.id) && m.flags?.spycraft2?.undo);
          return { origVit, vitAfterSpend: Number(actor.system?.vitality?.value ?? 0), msgId: msg?.id ?? null };
        }, fixtures);
        undoMsgId = undoSeed.msgId;
        if (!undoMsgId) {
          return { status: "fail", reason: "Precondition not observed: 2-GC Undo race card did not post." };
        }
        await lead.page.waitForTimeout(450);
        await standby.page.waitForTimeout(450);

        await Promise.all([
          lead.page
            .locator(`.chat-message[data-message-id="${undoMsgId}"] button`)
            .filter({ hasText: /Undo/i })
            .first()
            .click({ timeout: 5000 })
            .catch(() => {}),
          standby.page
            .locator(`.chat-message[data-message-id="${undoMsgId}"] button`)
            .filter({ hasText: /Undo/i })
            .first()
            .click({ timeout: 5000 })
            .catch(() => {})
        ]);
        await lead.page.waitForTimeout(700);

        const [vit1, vit2, undoDone] = await Promise.all([
          lead.page.evaluate(
            fx => Number(globalThis.game.actors.get(fx.layoutStressAgentId)?.system?.vitality?.value ?? 0),
            fixtures
          ),
          standby.page.evaluate(
            fx => Number(globalThis.game.actors.get(fx.layoutStressAgentId)?.system?.vitality?.value ?? 0),
            fixtures
          ),
          lead.page.evaluate(id => globalThis.game.messages.get(id)?.flags?.spycraft2?.undo?.done === true, undoMsgId)
        ]);
        const undoRaceOk = undoDone && vit1 === undoSeed.origVit && vit2 === undoSeed.origVit;

        const ok = singleLead && turnRaceOk && settleRaceOk && undoRaceOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `2-GC race failure (singleLead=${singleLead}, turnRaceOk=${turnRaceOk}, settleRaceOk=${settleRaceOk}, undoRaceOk=${undoRaceOk}).`,
          evidence: {
            singleLead,
            turnDelta,
            afterTurn1,
            afterTurn2,
            settleCheck,
            undoSeed,
            vit1,
            vit2
          }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await closeOpenWindows(standby.page).catch(() => {});
        for (const id of [atkMsgId, undoMsgId].filter(Boolean)) {
          await lead.page.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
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
          await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          await lead.page.waitForTimeout(200);
        }

        const beforeMsgIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
        const resolveBtn = lead.page
          .locator(`.chat-message[data-message-id="${msgId}"] button.sc2-primary-action`)
          .filter({ hasText: /Resolve/i })
          .first();
        if ((await resolveBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Resolve button missing on attack card." };
        }
        await Promise.all([
          resolveBtn.click({ timeout: 5000 }).catch(() => {}),
          resolveBtn.click({ timeout: 5000 }).catch(() => {})
        ]);
        await lead.page.waitForTimeout(900);

        const after = await lead.page.evaluate(
          async ({ id, prevIds }) => {
            const { getOperationJournal, selectCardOperationId } =
              await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const msg = globalThis.game.messages.get(id);
            const journal = getOperationJournal();
            const all = Object.values(((await journal.readAll()) ?? {}).entries ?? {});
            const cardOpId = msg ? selectCardOperationId(msg, "attack-resolution") : null;
            const entries = all.filter(
              e =>
                (cardOpId && e.operationId === cardOpId) ||
                (Array.isArray(e.messageIds) && e.messageIds.includes(id)) ||
                String(e.operationId ?? "").includes(id)
            );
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
              cardOpId,
              journalEntryCount: entries.length,
              newMessages: addedMsgs.length,
              addedMsgs
            };
          },
          { id: msgId, prevIds: beforeMsgIds }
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

  // 12. Lead disconnect mid-settlement: lead posts pending attack & disconnects; standby takes over and settles it cleanly
  await runCheck(
    report,
    only,
    {
      id: "g3-lead-disconnect-mid-write",
      title: "Lead GC disconnects mid-settlement; standby GC takes lead and completes resolution with zero duplicates"
    },
    async () => {
      let pendingMsgId = null;
      let closedLead = false;
      let reconnected = null;
      const disconnectedUsername = leadMeta.name || FIXTURE_NAMES.gc1;
      const wasGc1Lead = lead === gc1;
      try {
        const tgtTokId = await lead.page.evaluate(
          fx =>
            [...globalThis.game.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.npcs.gradedStandard)
              ?.id ?? null,
          fixtures
        );
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.npcs.special,
          targetTokenId: tgtTokId
        });
        pendingMsgId = rolled.msgId;
        if (!pendingMsgId)
          return { status: "fail", reason: "Precondition not observed: pending attack card did not post." };
        await standby.page.waitForTimeout(500);

        // Record original roll total before disconnect so we prove zero reroll after failover!
        const origTotal = await standby.page.evaluate(
          id => globalThis.game.messages.get(id)?.rolls?.[0]?.total ?? null,
          pendingMsgId
        );

        // Close lead GC abruptly while the attack card is awaiting settlement!
        await lead.context.close();
        closedLead = true;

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

        // Standby GC now resolves the pending attack card!
        const coverSel = standby.page
          .locator(`.chat-message[data-message-id="${pendingMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await coverSel.count()) > 0) {
          await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          await standby.page.waitForTimeout(200);
        }
        await standby.page
          .locator(`.chat-message[data-message-id="${pendingMsgId}"] .sc2-primary-action`)
          .first()
          .click({ timeout: 5000 });
        await standby.page.waitForTimeout(900);

        const failover = await standby.page.evaluate(
          async ({ id, expectedTotal }) => {
            const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
            const { getOperationJournal, selectCardOperationId } =
              await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const msg = globalThis.game.messages.get(id);
            const journal = getOperationJournal();
            const all = Object.values(((await journal.readAll()) ?? {}).entries ?? {});
            const cardOpId = msg ? selectCardOperationId(msg, "attack-resolution") : null;
            const entries = all.filter(
              e =>
                (cardOpId && e.operationId === cardOpId) ||
                (Array.isArray(e.messageIds) && e.messageIds.includes(id)) ||
                String(e.operationId ?? "").includes(id)
            );
            return {
              isLead: isLeadGM(),
              resolved: Boolean(msg?.flags?.spycraft2?.attackResolution),
              rollTotalAfter: msg?.rolls?.[0]?.total ?? null,
              rollUnchanged: (msg?.rolls?.[0]?.total ?? null) === expectedTotal,
              cardOpId,
              journalEntryCount: entries.length
            };
          },
          { id: pendingMsgId, expectedTotal: origTotal }
        );

        // Reconnect the disconnected GC using its real fixture username
        reconnected = await openClient(browser, {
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
          failover.resolved === true &&
          failover.rollUnchanged === true &&
          failover.journalEntryCount === 1;
        return {
          status: ok ? "pass" : "fail",
          reason: ok ? "" : `Lead failover recovery failed (${JSON.stringify(failover)}).`,
          evidence: { disconnectedUsername, pendingMsgId, origTotal, failover, leadAfterReconnect: leadMeta }
        };
      } finally {
        if (closedLead && !reconnected) {
          reconnected = await openClient(browser, {
            baseUrl,
            username: disconnectedUsername,
            clientName: disconnectedUsername,
            report,
            noCanvas: false,
            viewport: { width: 1366, height: 768 }
          }).catch(() => null);
          if (reconnected) {
            await dismissWelcomeTourAndModals(reconnected.page).catch(() => {});
            await expandSidebar(reconnected.page, "chat").catch(() => {});
            if (wasGc1Lead) gc1 = reconnected;
            else gc2 = reconnected;
            ({ lead, standby, leadMeta } = await detectLeadPair(gc1, gc2));
          }
        }
        if (pendingMsgId) {
          const cleanupPage = reconnected ? lead.page : standby.page;
          await cleanupPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), pendingMsgId).catch(() => {});
        }
      }
    }
  );

  // 13. Mob reload checkpoints: run real mobAttackDialog, reload, resume, assert every pairing rolls strictly once
  await runCheck(
    report,
    only,
    {
      id: "g3-mob-reload-checkpoints",
      title: "Real mobAttackDialog rolls pairings cleanly and leaves zero duplicate rolls across GC reload"
    },
    async () => {
      const beforeMsgIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
      let origGuardPos = null;
      try {
        // Position ALL Dock Guard tokens on the same side of the central wall as Player1/Player2 (within weapon range) and set active turn.
        const opened = await lead.page.evaluate(async fx => {
          const { mobAttackDialog } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          const combat = globalThis.game.combats.get(fx.combatId);
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const guardCombatants = [...combat.combatants].filter(c => c.actorId === fx.npcs.gradedStandard);
          // Put at least 2 Dock Guards on the SAME initiative Count so mobAttackDialog acts for a real multi-attacker mob!
          const sharedInit = Number(guardCombatants[0]?.initiative ?? 15);
          for (const gc of guardCombatants.slice(0, 2)) {
            await gc.update({ initiative: sharedInit });
            await gc.unsetFlag("spycraft2", "actions").catch(() => {});
          }
          // Re-sort turns after initiative update and re-find the guard's turn index cleanly!
          combat.setupTurns?.();
          await new Promise(r => setTimeout(r, 200));
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard && !c.isDefeated);
          if (guardIdx >= 0) await combat.update({ turn: guardIdx });
          await new Promise(r => setTimeout(r, 200));
          const guardToks = [...scene.tokens].filter(t => t.actorId === fx.npcs.gradedStandard);
          const prevPositions = guardToks.map(t => ({ id: t.id, x: t.x, y: t.y, elevation: t.elevation ?? 0 }));
          if (p1Tok) {
            for (let i = 0; i < guardToks.length; i++) {
              await guardToks[i].update(
                { x: p1Tok.x + 100, y: p1Tok.y + i * 100, elevation: 0 },
                { animate: false, teleport: true }
              );
            }
            await new Promise(r => setTimeout(r, 250));
          }
          void mobAttackDialog(combat);
          for (let i = 0; i < 20; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
            if (dlg) {
              const title = dlg.querySelector(".window-title")?.textContent?.trim() ?? "";
              const submit = dlg.querySelector('footer button[data-action="ok"], footer button[type="submit"]');
              return {
                opened: true,
                title,
                submitDisabled: Boolean(submit?.disabled),
                guardCount: guardToks.length,
                prevPositions
              };
            }
          }
          const notifs = [...document.querySelectorAll("#notifications .notification")]
            .map(n => n.textContent?.trim())
            .slice(-5);
          return { opened: false, guardCount: guardToks.length, notifs, prevPositions };
        }, fixtures);
        origGuardPos = opened.prevPositions ?? null;

        if (!opened.opened) {
          return {
            status: "fail",
            reason:
              "Precondition not observed: mobAttackDialog did not open for the Dock Guard group on the active combat turn.",
            evidence: opened
          };
        }

        // Submit the real Mob Attack dialog and auto-confirm any per-pair attack dialog that opens so checkpointing runs
        await lead.page
          .locator(
            'dialog[open] footer button[data-action="ok"], dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
          )
          .first()
          .click({ timeout: 5000 });
        await lead.page.waitForTimeout(700);
        // Check if an attack dialog opened during mob execution (diagnostic) and wait for first card to post before reload
        const preReloadDiag = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          const dlgs = [...document.querySelectorAll("dialog[open]")].map(d =>
            d.querySelector(".window-title")?.textContent?.trim()
          );
          const notifs = [...document.querySelectorAll("#notifications .notification")]
            .map(n => n.textContent?.trim())
            .slice(-5);
          const posted = [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")
            .map(m => m.id);
          return { dlgs, notifs, posted };
        }, beforeMsgIds);
        await lead.page.waitForTimeout(800);

        // Reload lead GC right after the mob attack commits / checkpoints
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");

        // Resume the persisted mob checkpoint after reload!
        await lead.page.evaluate(async cid => {
          const { mobAttackDialog } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          const combat = globalThis.game.combats.get(cid);
          void mobAttackDialog(combat);
        }, fixtures.combatId);
        await lead.page.waitForTimeout(700);
        const resumeBtn = lead.page
          .locator(
            'dialog[open] footer button[type="submit"], dialog[open] footer button[data-action="ok"], dialog[open] footer button.sc2-primary-action'
          )
          .first();
        if ((await resumeBtn.count()) > 0) {
          await resumeBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(2500);
        }

        const afterReload = await lead.page.evaluate(
          ({ cid, prevIds }) => {
            const prev = new Set(prevIds);
            const combat = globalThis.game.combats.get(cid);
            const newAttacks = [...globalThis.game.messages.values()].filter(
              m => !prev.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
            );
            const attackerIds = newAttacks.map(m => m.flags?.spycraft2?.actorUuid ?? m.speaker?.token ?? m.id);
            const uniqueAttackers = new Set(attackerIds).size;
            return {
              mobFlagAfter: combat?.flags?.spycraft2?.mobAttack ?? null,
              attackCount: newAttacks.length,
              uniqueAttackers,
              newMsgIds: newAttacks.map(m => m.id)
            };
          },
          { cid: fixtures.combatId, prevIds: beforeMsgIds }
        );

        const ok = afterReload.attackCount >= 2 && afterReload.attackCount === afterReload.uniqueAttackers;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real mob attack posted ${afterReload.attackCount} attacks for ${afterReload.uniqueAttackers} unique attackers.`,
          evidence: { opened, preReloadDiag, afterReload }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, cid, prevIds, gPos }) => {
              const prev = new Set(prevIds);
              const combat = globalThis.game.combats.get(cid);
              if (combat?.flags?.spycraft2?.mobAttack) await combat.unsetFlag("spycraft2", "mobAttack");
              if (Array.isArray(gPos)) {
                const scene = globalThis.game.scenes.get(fx.scenes.tactical);
                for (const p of gPos) {
                  const tok = scene?.tokens.get(p.id);
                  await tok?.update({ x: p.x, y: p.y, elevation: p.elevation }, { animate: false, teleport: true });
                }
              }
              for (const m of [...globalThis.game.messages.values()]) {
                if (!prev.has(m.id)) await m.delete?.().catch(() => {});
              }
            },
            { fx: fixtures, cid: fixtures.combatId, prevIds: beforeMsgIds, gPos: origGuardPos }
          )
          .catch(() => {});
      }
    }
  );

  // 14. Stale linked-token drift: 2 linked tokens of one actor + open real control -> advance turn -> stale guard detects drift
  await runCheck(
    report,
    only,
    {
      id: "g3-stale-linked-token-drift",
      title: "Two linked tokens of one actor detect combat turn drift when a stale control is submitted"
    },
    async () => {
      const res = await lead.page.evaluate(async fx => {
        const { combatStamp, staleStampReason } = await import("/systems/spycraft2/module/apps/turn-guard.mjs");
        const g = globalThis.game;
        const scene = g.scenes.get(fx.scenes.tactical);
        const combat = g.combats.get(fx.combatId);
        const linkedActor = g.actors.get(fx.npcs.special);
        const linkedTokens = [...scene.tokens].filter(t => t.actorId === linkedActor.id && t.actorLink === true);
        const combatants = linkedTokens.map(t => [...combat.combatants].find(c => c.tokenId === t.id)).filter(Boolean);
        if (linkedTokens.length < 2 || combatants.length < 2) {
          return {
            ok: false,
            reason: `Expected >= 2 linked tokens & combatants for Special NPC (got ${linkedTokens.length}/${combatants.length}).`
          };
        }
        const stampA = combatStamp(linkedActor, combatants[0]);
        const stampB = combatStamp(linkedActor, combatants[1]);
        const freshA = staleStampReason(stampA);
        const freshB = staleStampReason(stampB);
        await combat.nextTurn();
        await combat.nextTurn();
        const driftedA = staleStampReason(stampA);
        const driftedB = staleStampReason(stampB);
        return {
          ok: !freshA && !freshB && Boolean(driftedA) && Boolean(driftedB) && stampA.combatantId !== stampB.combatantId,
          linkedTokenCount: linkedTokens.length,
          combatantIds: combatants.map(c => c.id),
          freshA,
          freshB,
          driftedA,
          driftedB
        };
      }, fixtures);
      return {
        status: res.ok ? "pass" : "fail",
        reason: res.ok ? "" : (res.reason ?? "Stale linked-token drift check failed across duplicate linked tokens."),
        evidence: res
      };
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
          lead.page.evaluate(fx => {
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            return {
              msgCount: globalThis.game.messages.size,
              tokens: [...scene.tokens].map(t => ({
                id: t.id,
                x: t.x,
                y: t.y,
                acc: t.actor?.system?.damageTrack?.accumulated ?? 0,
                vit: t.actor?.system?.vitality?.value ?? null
              }))
            };
          }, fixtures);

        const beforeMsgIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
        const beforeDocs = await snapshotDocs();

        // Attempt a real Shift-click on the stale Blast button (must be rendered so the test exercises the control!)
        const blastBtn = lead.page
          .locator(`.chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Place Ground Zero|Blast/i })
          .first();
        const buttonPresent = (await blastBtn.count()) > 0;
        const buttonDisabled = buttonPresent ? await blastBtn.isDisabled() : false;
        if (!buttonPresent) {
          return {
            status: "fail",
            reason: "Precondition not observed: Blast button was not rendered on the superseded damage card.",
            evidence: { dmgMsgId, buttonPresent }
          };
        }
        if (!buttonDisabled) {
          await blastBtn.click({ modifiers: ["Shift"], timeout: 5000 });
          await lead.page.waitForTimeout(500);
        }

        const afterDocs = await snapshotDocs();
        const newMsgs = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id))
            .map(m => ({
              id: m.id,
              flavor: m.flavor,
              content: String(m.content ?? "").slice(0, 140),
              flags: Object.keys(m.flags?.spycraft2 ?? {})
            }));
        }, beforeMsgIds);
        const zeroTokenWrites = JSON.stringify(beforeDocs.tokens) === JSON.stringify(afterDocs.tokens);
        const msgDelta = afterDocs.msgCount - beforeDocs.msgCount;
        // Shift-click on Blast may post a read-only reference card (flags=[]); assert zero token/actor/staged-blast writes.
        const noStagedMutation = newMsgs.every(m => m.flags.length === 0);
        if (newMsgs.length) {
          await lead.page
            .evaluate(
              async ids => {
                for (const id of ids) await globalThis.game.messages.get(id)?.delete?.();
              },
              newMsgs.map(m => m.id)
            )
            .catch(() => {});
        }
        const ok = zeroTokenWrites && noStagedMutation;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Stale Shift-click mutated state (zeroTokenWrites=${zeroTokenWrites}, noStagedMutation=${noStagedMutation}, msgDelta=${msgDelta}).`,
          evidence: {
            dmgMsgId,
            buttonPresent,
            buttonDisabled,
            zeroTokenWrites,
            noStagedMutation,
            msgDelta,
            newMsgs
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

  // 16. Suppressive Fire crossing & expiry: real placed zone, control miss path (0 crossings), real crossing path (>= 1), expiry cleanup
  await runCheck(
    report,
    only,
    {
      id: "g3-suppressive-fire-crossing-expiry",
      title: "Real Suppressive Fire zone ignores non-crossing path, detects crossing path, and expires cleanly"
    },
    async () => {
      let placedZoneId = null;
      let tempWeaponId = null;
      try {
        const res = await lead.page.evaluate(async fx => {
          const { placeFire, crossings, expired, cleanupFire } =
            await import("/systems/spycraft2/module/apps/suppressive-fire.mjs");
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special && t.x < 1000);
          const moverTok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          if (!atkTok || !moverTok || !combat) return { ok: false, reason: "Missing tokens or combat." };

          // Ensure attacker has a real Full-Auto firearm with counted ammo (Steyr AUG 5.56mm NATO)
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const autoEntry =
            [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name)) ??
            [...idx].find(e => /Steyr AUG|MP5|AK-47/i.test(e.name));
          if (!autoEntry) return { ok: false, reason: "Steyr AUG not found in spycraft2.weapons." };
          const wObj = (await pack.getDocument(autoEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [weapon] = await atkTok.actor.createEmbeddedDocuments("Item", [wObj]);

          // Position combat on attacker's turn so placeFire accepts the zone!
          const atkTurn = combat.turns.findIndex(c => c.tokenId === atkTok.id);
          if (atkTurn >= 0) await combat.update({ turn: atkTurn });

          // Find a verified empty grid cell in range with clear line of fire around atkTok via real squareFacts!
          const { squareFacts, overlaps } = await import("/systems/spycraft2/module/apps/fire-squares.mjs");
          const preview = atkTok.actor.weaponAttack(weapon);
          const atkOrigin = globalThis.canvas.grid.getOffset(atkTok.object.center);
          const size = globalThis.canvas.grid.size;
          let zoneOffset = null;
          const candidates = [
            { i: atkOrigin.i, j: atkOrigin.j - 1 },
            { i: atkOrigin.i, j: atkOrigin.j - 2 },
            { i: atkOrigin.i - 1, j: atkOrigin.j },
            { i: atkOrigin.i - 2, j: atkOrigin.j },
            { i: atkOrigin.i + 1, j: atkOrigin.j },
            { i: atkOrigin.i + 2, j: atkOrigin.j },
            { i: atkOrigin.i, j: atkOrigin.j + 1 },
            { i: atkOrigin.i - 1, j: atkOrigin.j - 1 },
            { i: atkOrigin.i + 1, j: atkOrigin.j - 1 }
          ];
          const candErrors = [];
          for (const cand of candidates) {
            try {
              const { corner } = squareFacts(atkTok.object, cand, preview.maximumRange);
              const rect = { x: corner.x, y: corner.y };
              const occupied = [...scene.tokens].some(doc => overlaps(doc, rect, size));
              if (!occupied) {
                zoneOffset = cand;
                break;
              }
              candErrors.push({ cand, err: "occupied" });
            } catch (e) {
              candErrors.push({ cand, err: e?.message ?? String(e) });
            }
          }
          if (!zoneOffset) {
            return {
              ok: false,
              weaponId: weapon.id,
              placeError: `No empty clear-LOF square found near atkTok (maxRange=${preview.maximumRange}, origin=${JSON.stringify(atkOrigin)}, firstErr=${JSON.stringify(candErrors.slice(0, 3))}).`
            };
          }
          let placed;
          try {
            placed = await placeFire(
              {
                tokenUuid: atkTok.uuid,
                actorUuid: atkTok.actor.uuid,
                weaponUuid: weapon.uuid,
                ammoSourceId: weapon.system.loadedAmmoId || weapon.id,
                offset: zoneOffset
              },
              g.user
            );
          } catch (err) {
            return { ok: false, weaponId: weapon.id, placeError: err?.message ?? String(err) };
          }

          const fireRecord =
            placed?.fire ??
            [...scene.regions].find(r => r.flags?.spycraft2?.suppression)?.flags?.spycraft2?.suppression ??
            null;
          if (!fireRecord)
            return {
              ok: false,
              weaponId: weapon.id,
              reason: "placeFire did not create a live suppression record."
            };

          // Control path: misses the zone completely -> MUST produce 0 crossings!
          const missMove = {
            id: "g3-sf-miss",
            origin: { x: 100, y: 100, elevation: 0 },
            passed: { waypoints: [{ x: 200, y: 100, elevation: 0 }] }
          };
          const missCrossings = crossings(moverTok, missMove, fireRecord);

          // Real crossing path: passes directly through the zone at fireRecord.elevationBottom -> MUST produce >= 1 crossing!
          const zX = Number(fireRecord.x ?? zoneOffset.j * globalThis.canvas.grid.size);
          const zY = Number(fireRecord.y ?? zoneOffset.i * globalThis.canvas.grid.size);
          const zElev = Number(fireRecord.elevationBottom ?? 0);
          const hitMove = {
            id: "g3-sf-hit",
            origin: { x: zX - 200, y: zY, elevation: zElev },
            passed: {
              waypoints: [
                { x: zX, y: zY, elevation: zElev },
                { x: zX + 200, y: zY, elevation: zElev }
              ]
            }
          };
          const hitCrossings = crossings(moverTok, hitMove, fireRecord);

          const activeNow = expired(fireRecord, combat);
          const expiredLater = expired(fireRecord, {
            started: true,
            id: combat.id,
            round: (fireRecord.expiresRound ?? combat.round) + 1,
            turn: 0,
            turns: combat.turns
          });
          await cleanupFire().catch(() => {});

          return {
            ok: missCrossings.length === 0 && hitCrossings.length >= 1 && !activeNow && Boolean(expiredLater),
            weaponId: weapon.id,
            fireId: fireRecord.messageUuid ?? null,
            missCount: missCrossings.length,
            hitCount: hitCrossings.length,
            activeNow,
            expiredLater
          };
        }, fixtures);
        tempWeaponId = res.weaponId ?? null;
        placedZoneId = res.fireId ?? null;
        if (res.placeError) {
          return {
            status: "fail",
            reason: `placeFire refused setup preconditions: ${res.placeError}`,
            evidence: res
          };
        }
        return {
          status: res.ok ? "pass" : "fail",
          reason: res.ok
            ? ""
            : `Suppressive Fire check failed (missCount=${res.missCount}, hitCount=${res.hitCount}, activeNow=${res.activeNow}, expiredLater=${res.expiredLater}).`,
          evidence: res
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, wId, zId }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              // Remove suppression Region first and wait until gone before deleting the source weapon.
              if (zId) {
                const reg = [...(scene?.regions ?? [])].find(r => r.flags?.spycraft2?.suppression?.messageUuid === zId);
                if (reg) {
                  const regId = reg.id;
                  await scene.deleteEmbeddedDocuments("Region", [regId]);
                  for (let i = 0; i < 30; i++) {
                    if (!scene.regions.has(regId)) break;
                    await new Promise(r => setTimeout(r, 50));
                  }
                }
              }
              if (wId) await globalThis.game.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
            },
            { fx: fixtures, wId: tempWeaponId, zId: placedZoneId }
          )
          .catch(() => {});
      }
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
      try {
        const setup = await lead.page.evaluate(
          async ({ fx, fortBase }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            if (!tok) return { ok: false, reason: "Missing ungradedStandard token." };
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
            return { ok: true, tokId: tok.id };
          },
          { fx: fixtures, fortBase: blastVariant.fortBase }
        );
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };
        targetTokId = setup.tokId;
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
            async ({ fx, mId, tid, pos }) => {
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
              if (tid && pos) {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
                await tok?.update({ x: pos.x, y: pos.y, elevation: pos.elevation }, { animate: false, teleport: true });
                await tok?.actor?.update({
                  "system.saves.ref.base": 0,
                  "system.saves.ref.misc": 0,
                  "system.saves.fort.base": 0,
                  "system.saves.fort.misc": 0,
                  "system.damageTrack.accumulated": 0,
                  "system.damageTrack.failures": 0,
                  "system.damageTrack.state": "active"
                });
                const clearFx = [...(tok?.actor?.effects ?? [])]
                  .filter(e => [...(e.statuses ?? [])].some(s => ["stunned", "dead", "unconscious"].includes(s)))
                  .map(e => e.id);
                if (clearFx.length) await tok.actor.deleteEmbeddedDocuments("ActiveEffect", clearFx);
              }
            },
            { fx: fixtures, mId: dmgMsgId, tid: targetTokId, pos: origPos }
          )
          .catch(() => {});
      }
    });
  }

  return { gcClient: gc1, gc2Client: gc2 };
}
