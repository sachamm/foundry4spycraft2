/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 3 Part 2: Deep Concurrency, Penetration, Opposed Maneuver, Suppressive Fire,
 * Lead Failover, and Mob Checkpoint Recovery Checks (#834).
 *
 * Implements the 7 checks deferred from Gate 3 Part 1 (#895) so `--gate=3` runs all 19 checks.
 */
import { FIXTURE_NAMES } from "../fixtures.mjs";
import {
  clearForcedD20,
  closeOpenWindows,
  dismissWelcomeTourAndModals,
  expandSidebar,
  openClient,
  setForcedD20
} from "../session.mjs";

/** Helper: capture recipient-visible chat card summary for a set of message IDs on a Player page. */
async function captureRecipientCards(page, msgIds) {
  return page.evaluate(ids => {
    const g = globalThis.game;
    return ids.map(id => {
      const m = g?.messages?.get(id);
      const el = document.querySelector(`.chat-message[data-message-id="${id}"]`);
      return {
        id,
        inCollection: Boolean(m),
        inDom: Boolean(el),
        resolved: Boolean(m?.flags?.spycraft2?.attackResolution),
        rollTotal: m?.rolls?.[0]?.total ?? null
      };
    });
  }, msgIds);
}

/**
 * Run the 7 Gate 3 Part 2 checks and return any updated `{ gc1, gc2, lead, standby }` handles
 * (since `g3-lead-disconnect-mid-write` disconnects and reconnects the lead GC).
 */
export async function runGate3Part2Checks({
  browser,
  baseUrl,
  handles,
  gc1,
  gc2,
  lead,
  standby,
  p1Page,
  p2Page,
  fixtures,
  report,
  only,
  runCheck,
  rollRealAttack,
  detectLeadPair
}) {
  // 3. Penetrating multi-hit cover: real Burst attack through Half Cover -> cover penetration review -> per-hit damage applied
  await runCheck(
    report,
    only,
    {
      id: "g3-penetrating-multihit-cover",
      title: "Real penetrating multi-hit Burst through 3/4 Cover resolves cover penetration and applies every hit"
    },
    async () => {
      let tempWeaponId = null;
      try {
        await closeOpenWindows(lead.page);
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.layoutStressAgentId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
          if (!attacker || !atkTok || !tgtTok) {
            return { ok: false, reason: "Missing attacker or Special NPC target token." };
          }
          // Position 10 ft apart at (100,100) vs (300,100) — completely clear of other tokens (no firing-into-melee -4) and smoke Regions
          await atkTok.update({ x: 100, y: 100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.update({ x: 300, y: 100, elevation: 0 }, { animate: false, teleport: true });
          const shakenIds = [...attacker.effects]
            .filter(e => [...(e.statuses ?? [])].includes("shaken"))
            .map(e => e.id);
          if (shakenIds.length) await attacker.deleteEmbeddedDocuments("ActiveEffect", shakenIds);
          await attacker.update({ "system.proficiencies.heavy": true, "system.proficiencies.rifle": true });

          const wPack = g.packs.get("spycraft2.weapons");
          const wIdx = await wPack.getIndex({ fields: ["name"] });
          const burstEntry = [...wIdx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!burstEntry) return { ok: false, reason: "Steyr AUG Burst weapon not found in spycraft2.weapons." };
          const wObj = (await wPack.getDocument(burstEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);

          // With 3/4 cover (+6), coveredDefense = baseDef (12) + 6 = 18.
          // Aim for total = baseDef + 5 (= 17): beats uncovered Defense 12 by +5 (2 Burst hits!), both intercepted by 3/4 cover (18)!
          const preview = attacker.weaponAttack(w, { fireAction: "burst" });
          const atkBonus = Number(preview?.bonus ?? 0);
          const baseDef = Number(tgtTok.actor?.system?.defense?.total ?? 12);
          const neededD20 = Math.max(2, Math.min(19, baseDef + 5 - atkBonus));
          return {
            ok: true,
            weaponId: w.id,
            weaponName: w.name,
            targetTokId: tgtTok.id,
            targetActorUuid: tgtTok.actor.uuid,
            atkBonus,
            baseDef,
            neededD20,
            vitBefore: Number(tgtTok.actor?.system?.vitality?.value ?? 0),
            wndBefore: Number(tgtTok.actor?.system?.wounds?.value ?? 0)
          };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason, evidence: setup };

        await setForcedD20(lead.page, setup.neededD20);
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.layoutStressAgentId,
          weaponId: tempWeaponId,
          targetTokenId: setup.targetTokId,
          fireAction: "burst"
        });
        await clearForcedD20(lead.page);
        const atkMsgId = rolled.msgId;
        if (!atkMsgId) return { status: "fail", reason: "Precondition not observed: Burst attack card did not post." };
        await lead.page.waitForTimeout(450);

        // Select Three-Quarters Cover (+6 Defense, value "3") on the inline cover picker so 2 Burst hits are intercepted
        const coverSel = lead.page
          .locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await coverSel.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: inline cover picker missing on Burst attack card."
          };
        }
        await coverSel.selectOption("3");
        await lead.page.waitForTimeout(300);

        // Click Resolve -> must open the "Review cover — protecting ..." penetration dialog!
        const resolveBtn = lead.page
          .locator(`.chat-message[data-message-id="${atkMsgId}"] button.sc2-primary-action`)
          .filter({ hasText: /Resolve/i })
          .first();
        if ((await resolveBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Resolve button missing on Burst attack card." };
        }
        await resolveBtn.click({ timeout: 5000 });
        await lead.page.waitForTimeout(600);

        // If directHits === 0, Resolve opens "Work out penetration…" dialog; if directHits > 0 (mixed multi-hit),
        // Resolve sets coverAwaiting directly on the card. Handle both cleanly and require coverAwaiting to be set!
        const penBtn = lead.page
          .locator('dialog[open]:not(.closing) footer button[type="submit"], dialog[open]:not(.closing) footer button')
          .filter({ hasText: /Work out penetration/i })
          .first();
        if ((await penBtn.count()) > 0 && (await penBtn.isVisible())) {
          await penBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(600);
        }
        const coverAwaitingReady = await lead.page.evaluate(mId => {
          const f = globalThis.game.messages.get(mId)?.flags?.spycraft2 ?? {};
          return {
            hasCoverAwaiting: Boolean(f.coverAwaiting),
            potentialHits: Number(f.coverAwaiting?.basis?.potentialHits ?? 0),
            directHits: Number(f.coverAwaiting?.basis?.directHits ?? 0),
            interceptedHits: Number(f.coverAwaiting?.basis?.interceptedHits ?? 0)
          };
        }, atkMsgId);
        if (!coverAwaitingReady.hasCoverAwaiting || coverAwaitingReady.potentialHits < 2) {
          return {
            status: "fail",
            reason: `Precondition not observed: coverAwaiting multi-hit basis missing (${JSON.stringify(coverAwaitingReady)}).`,
            evidence: { setup, atkMsgId, coverAwaitingReady }
          };
        }

        // Cover interception creates a cover damage/review step on the card; drive the cover save & penetration review
        // until the attack resolves with cover interception recorded, then roll & apply every penetrating hit!
        let stepsTaken = [];
        for (let step = 0; step < 8; step++) {
          const state = await lead.page.evaluate(mId => {
            const msg = globalThis.game.messages.get(mId);
            const f = msg?.flags?.spycraft2 ?? {};
            const card = document.querySelector(`.chat-message[data-message-id="${mId}"]`);
            const btns = [...(card?.querySelectorAll("button") ?? [])].map(b => ({
              text: b.textContent?.trim() ?? "",
              disabled: b.disabled
            }));
            const openDlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
            return {
              coverComplete: f.coverInterception?.state === "complete" || f.coverInterception?.state === "reviewed",
              coverInterception: f.coverInterception ?? null,
              btns,
              openDlgTitle: openDlg?.querySelector(".window-title")?.textContent?.trim() ?? null
            };
          }, atkMsgId);

          if (state.openDlgTitle) {
            // Submit cover damage/penetration review dialog: set each shot's result="penetrated", remaining damage, and confirmed checkbox
            await lead.page.evaluate(() => {
              const dlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
              if (!dlg) return;
              for (const sel of dlg.querySelectorAll('select[name^="result"]')) {
                sel.value = "penetrated";
                sel.dispatchEvent(new Event("change", { bubbles: true }));
              }
              for (const inp of dlg.querySelectorAll('input[name^="remaining"]')) {
                inp.value = "1";
                inp.dispatchEvent(new Event("input", { bubbles: true }));
                inp.dispatchEvent(new Event("change", { bubbles: true }));
              }
              for (const cb of dlg.querySelectorAll('input[type="checkbox"]')) {
                if (
                  cb.name === "confirmed" ||
                  /penetrat|pierce|fail|confirm|through/i.test(`${cb.name} ${cb.closest("label")?.textContent ?? ""}`)
                ) {
                  cb.checked = true;
                  cb.dispatchEvent(new Event("change", { bubbles: true }));
                }
              }
            });
            const dlgOk = lead.page
              .locator("dialog[open]:not(.closing)")
              .last()
              .locator('footer button[type="submit"], footer button.sc2-primary-action')
              .first();
            if ((await dlgOk.count()) > 0 && (await dlgOk.isVisible())) {
              await dlgOk.click({ timeout: 5000 });
              stepsTaken.push(`dialog:${state.openDlgTitle}`);
            }
            await lead.page.waitForTimeout(700);
            continue;
          }
          if (state.coverComplete) break;

          // Prioritize rolling damage BEFORE clicking Review cover (otherwise Review cover re-opens before damage exists)
          const rollOrigBtn = lead.page
            .locator(`.chat-message[data-message-id="${atkMsgId}"] button:not([disabled])`)
            .filter({ hasText: /Roll original damage|Roll damage/i })
            .first();
          const nextCardBtn =
            (await rollOrigBtn.count()) > 0
              ? rollOrigBtn
              : lead.page
                  .locator(`.chat-message[data-message-id="${atkMsgId}"] button:not([disabled])`)
                  .filter({ hasText: /Review cover|Finish cover|Penetration/i })
                  .first();
          if ((await nextCardBtn.count()) > 0) {
            await nextCardBtn.waitFor({ state: "visible", timeout: 5000 });
            const label = (await nextCardBtn.textContent())?.trim() ?? "";
            await nextCardBtn.evaluate(btn => btn.click());
            stepsTaken.push(`card:${label}`);
            await lead.page.waitForTimeout(800);
          } else {
            break;
          }
        }

        // Now roll damage for all penetrating hits if the card offers "Roll damage", OR collect the damage cards already rolled by "Roll original damage"
        const beforeDmgIds = await lead.page.evaluate(
          mId =>
            [...globalThis.game.messages.values()]
              .filter(
                m => m.flags?.spycraft2?.checkKind === "damage" && m.flags?.spycraft2?.sourceAttack?.uuid?.endsWith(mId)
              )
              .map(m => m.id),
          atkMsgId
        );
        const rollDmgBtn = lead.page
          .locator(`.chat-message[data-message-id="${atkMsgId}"] button:not([disabled])`)
          .filter({ hasText: /Roll damage/i })
          .first();
        if ((await rollDmgBtn.count()) > 0) {
          await rollDmgBtn.click({ timeout: 5000 });
          await lead.page.waitForTimeout(700);
        }

        const dmgCards = await lead.page.evaluate(mId => {
          return [...globalThis.game.messages.values()]
            .filter(
              m => m.flags?.spycraft2?.checkKind === "damage" && m.flags?.spycraft2?.sourceAttack?.uuid?.endsWith(mId)
            )
            .map(m => ({
              id: m.id,
              total: Number(m.flags?.spycraft2?.effectiveTotal ?? m.rolls?.[0]?.total ?? 0),
              hitIndex: m.flags?.spycraft2?.sourceAttack?.hitIndex ?? null
            }));
        }, atkMsgId);
        if (dmgCards.length < 2) {
          return {
            status: "fail",
            reason: `Precondition not observed: expected >= 2 damage cards for multi-hit penetrating Burst (got ${dmgCards.length}).`,
            evidence: { setup, atkMsgId, stepsTaken, beforeDmgIds, dmgCards }
          };
        }

        // Apply every damage card (prefer batch Apply all hits if present, else per-card Apply)
        const batchApply = lead.page
          .locator(`.chat-message[data-message-id="${atkMsgId}"] button:not([disabled])`)
          .filter({ hasText: /Apply all/i })
          .first();
        if ((await batchApply.count()) > 0) {
          await batchApply.click({ timeout: 5000 });
          await lead.page.waitForTimeout(900);
        } else {
          for (const dc of dmgCards) {
            const btn = lead.page
              .locator(`.chat-message[data-message-id="${dc.id}"] button:not([disabled])`)
              .filter({ hasText: /Apply/i })
              .first();
            if ((await btn.count()) === 0) {
              return {
                status: "fail",
                reason: `Precondition not observed: Apply button missing on damage card ${dc.id}.`,
                evidence: { setup, dmgCards }
              };
            }
            await btn.click({ timeout: 5000 });
            await lead.page.waitForTimeout(600);
          }
        }

        // Wait for both damage applications to land on the target actor before reading state or resetting
        await lead.page
          .waitForFunction(
            ({ fx, tId, expected }) => {
              const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
              const apps = Object.values(tok?.actor?.flags?.spycraft2?.damageApplications ?? {}).filter(
                a => a?.state === "complete"
              );
              return apps.length >= expected;
            },
            { fx: fixtures, tId: setup.targetTokId, expected: dmgCards.length },
            { timeout: 8000 }
          )
          .catch(() => {});
        await lead.page.waitForTimeout(300);

        const after = await lead.page.evaluate(
          ({ fx, mId, tId }) => {
            const g = globalThis.game;
            const msg = g.messages.get(mId);
            const res = msg?.flags?.spycraft2?.attackResolution ?? null;
            const ci = msg?.flags?.spycraft2?.coverInterception ?? null;
            const tok = g.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
            const actorApps = Object.values(tok?.actor?.flags?.spycraft2?.damageApplications ?? {}).filter(
              a => a?.state === "complete"
            );
            return {
              resolved: Boolean(res),
              coverGrade: Number(ci?.record?.basis?.grade ?? res?.cover?.grade ?? 0),
              coverBonus: Number(ci?.record?.basis?.coverBonus ?? res?.cover?.bonus ?? 0),
              coverInterceptionState: ci?.state ?? null,
              hits: Number(res?.hits ?? 0),
              vitAfter: Number(tok?.actor?.system?.vitality?.value ?? 0),
              wndAfter: Number(tok?.actor?.system?.wounds?.value ?? 0),
              actorAppCount: actorApps.length,
              actorAppLabels: actorApps.map(a => a.label ?? "")
            };
          },
          { fx: fixtures, mId: atkMsgId, tId: setup.targetTokId }
        );

        // Hit 1 (direct) applies full dmgCards[0].total; Hit 2 (penetrating cover) applies our reviewed remaining damage (1)
        const expectedLost = dmgCards[0].total + 1;
        const totalLost = setup.vitBefore - after.vitAfter + (setup.wndBefore - after.wndAfter);
        const everyHitApplied = after.actorAppCount === coverAwaitingReady.potentialHits && after.hits === 2;
        const coverMatches = after.coverGrade === 3 && after.coverBonus === 6;
        const coverReviewed =
          after.coverInterceptionState === "reviewed" || after.coverInterceptionState === "complete";
        const ok =
          after.resolved &&
          coverAwaitingReady.hasCoverAwaiting &&
          coverReviewed &&
          coverMatches &&
          everyHitApplied &&
          totalLost === expectedLost;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Penetrating multi-hit cover failed (resolved=${after.resolved}, coverState=${after.coverInterceptionState}, coverGrade=${after.coverGrade}/bonus=${after.coverBonus}, actorAppCount=${after.actorAppCount}/${coverAwaitingReady.potentialHits}, totalLost=${totalLost}/${expectedLost}).`,
          evidence: { setup, coverAwaitingReady, stepsTaken, dmgCards, after, totalLost, expectedLost }
        };
      } finally {
        await clearForcedD20(lead.page).catch(() => {});
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId }) => {
              if (wId) await globalThis.game.actors.get(fx.layoutStressAgentId)?.deleteEmbeddedDocuments("Item", [wId]);
            },
            { fx: fixtures, wId: tempWeaponId }
          )
          .catch(() => {});
      }
    }
  );

  // 7. Explosive destination invalidation (real Blast flow via rollAgentWeaponDamage + openBlast + real blocker token)
  await runCheck(
    report,
    only,
    {
      id: "g3-explosive-destination-invalidation",
      title: "Real Blast flow refuses settlement with zero writes when chosen escape square becomes occupied"
    },
    async () => {
      let tempWeaponId = null;
      let blockerTokId = null;
      let origTargetPos = null;
      try {
        await closeOpenWindows(lead.page);
        const res = await lead.page.evaluate(async fx => {
          const { rollAgentWeaponDamage } = await import("/systems/spycraft2/module/apps/damage-application.mjs");
          const { boxOf } = await import("/systems/spycraft2/module/apps/map.mjs");
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const attacker = g.actors.get(fx.npcs.special);
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!attacker || !targetTok) return { ok: false, reason: "Missing attacker or target token." };
          const origPos = { x: targetTok.x, y: targetTok.y, elevation: targetTok.elevation ?? 0 };

          // Place target in an open area with clear escape squares
          await targetTok.update({ x: 600, y: 600, elevation: 0 }, { animate: false, teleport: true });
          await new Promise(r => setTimeout(r, 200));

          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name", "system.damage"] });
          const blastEntry = [...idx].find(
            e => /rocket|fragmentation/i.test(e.name) && String(e.system?.damage ?? "").includes("d")
          );
          if (!blastEntry) return { ok: false, origPos, reason: "No Blast weapon found." };
          const wObj = (await pack.getDocument(blastEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);

          // Roll REAL Blast damage card (no hand-built ChatMessage!)
          const beforeIds = new Set([...g.messages.keys()]);
          void rollAgentWeaponDamage(attacker, w, { dialog: false, skipDialog: true });
          let dmgMsg = null;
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
            dmgMsg = [...g.messages.values()]
              .reverse()
              .find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (dmgMsg) break;
          }
          if (!dmgMsg) return { ok: false, origPos, weaponId: w.id, reason: "Real Blast damage card did not post." };

          // Drive the 3 real Blast dialogs (Place Ground Zero -> Confirm Ground Zero -> Blast exposure),
          // then place a real blocker token on the chosen escape square BEFORE clicking 'Resolve ready targets'!
          const gzBtn = document.querySelector(
            `.chat-message[data-message-id="${dmgMsg.id}"] button.sc2-primary-action`
          );
          if (!gzBtn || !/Place Ground Zero/i.test(gzBtn.textContent ?? "")) {
            return {
              ok: false,
              origPos,
              weaponId: w.id,
              reason: `Precondition not observed: 'Place Ground Zero' button missing (${gzBtn?.textContent ?? "none"}).`
            };
          }
          gzBtn.click();

          // Dialog 1: Place Ground Zero -> pick targetTok, set attack = 20 (hits Defense 15), click 'Check attack'
          let dlg1Ok = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            if (dlg && dlg.querySelector('select[name="source"]')) {
              const srcSel = dlg.querySelector('select[name="source"]');
              const tgtOpt = [...srcSel.options].find(o => o.textContent?.includes(targetTok.name));
              if (tgtOpt) {
                srcSel.value = tgtOpt.value;
                srcSel.dispatchEvent(new Event("change", { bubbles: true }));
              }
              const atkInput = dlg.querySelector('input[name="attack"]');
              if (atkInput) {
                atkInput.value = "20";
                atkInput.dispatchEvent(new Event("input", { bubbles: true }));
              }
              const okBtn = [...dlg.querySelectorAll("footer button")].find(b =>
                /Check attack/i.test(b.textContent ?? "")
              );
              okBtn?.click();
              dlg1Ok = Boolean(okBtn);
              break;
            }
          }
          if (!dlg1Ok)
            return { ok: false, origPos, weaponId: w.id, reason: "Place Ground Zero dialog did not submit." };

          // Dialog 2: Confirm Ground Zero -> click 'Review exposure'
          let dlg2Ok = false;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            const revBtn = dlg
              ? [...dlg.querySelectorAll("footer button")].find(b => /Review exposure/i.test(b.textContent ?? ""))
              : null;
            if (revBtn) {
              revBtn.click();
              dlg2Ok = true;
              break;
            }
          }
          if (!dlg2Ok)
            return { ok: false, origPos, weaponId: w.id, reason: "Confirm Ground Zero dialog did not open." };

          // Dialog 3: Blast exposure -> find targetTok's escape-square <select name="exit...">, place real blocker there, click Resolve!
          let chosenCoords = null;
          let exposureDlg = null;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            if (dlg && /Blast exposure/i.test(dlg.querySelector(".window-title")?.textContent ?? "")) {
              exposureDlg = dlg;
              const exitSel =
                [...dlg.querySelectorAll('select[name^="exit"]')].find(s =>
                  s.closest("fieldset, div, form")?.textContent?.includes(targetTok.name)
                ) ?? dlg.querySelector('select[name^="exit"]');
              const optText = exitSel?.options?.[0]?.textContent?.trim() ?? "";
              const m = optText.match(/(-?\d+)\s*,\s*(-?\d+)/);
              if (m) chosenCoords = { col: Number(m[1]), row: Number(m[2]) };
              break;
            }
          }
          if (!exposureDlg || !chosenCoords) {
            return {
              ok: false,
              origPos,
              weaponId: w.id,
              reason: `Blast exposure dialog or escape square missing (dlg=${Boolean(exposureDlg)}, chosen=${JSON.stringify(chosenCoords)}).`
            };
          }

          const gridSize = globalThis.canvas.grid.size;
          const blockerPx = { x: chosenCoords.col * gridSize, y: chosenCoords.row * gridSize };
          const [blocker] = await scene.createEmbeddedDocuments("Token", [
            {
              actorId: fx.npcs.ungradedStandard,
              actorLink: false,
              name: "Gate 3 Blast Blocker",
              x: blockerPx.x,
              y: blockerPx.y,
              elevation: 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }
          ]);
          await new Promise(r => setTimeout(r, 300));

          const beforeSnap = {
            x: targetTok.x,
            y: targetTok.y,
            vit: targetTok.actor?.system?.vitality?.value ?? null,
            wnd: targetTok.actor?.system?.wounds?.value ?? null,
            acc: targetTok.actor?.system?.damageTrack?.accumulated ?? 0,
            box: boxOf(targetTok.object)
          };
          const { onRefusal } = await import("/systems/spycraft2/module/error-notices.mjs");
          globalThis.__sc2BlastRefusals = [];
          globalThis.__sc2BlastRejects = [];
          globalThis.__sc2StopBlastRefusals?.();
          globalThis.__sc2StopBlastRefusals = onRefusal(msg => globalThis.__sc2BlastRefusals.push(String(msg)));
          globalThis.__sc2BlastRejHandler = ev =>
            globalThis.__sc2BlastRejects.push(String(ev?.reason?.message ?? ev?.reason ?? ""));
          window.addEventListener("unhandledrejection", globalThis.__sc2BlastRejHandler);

          return {
            ok: true,
            origPos,
            weaponId: w.id,
            blockerTokId: blocker.id,
            dmgMsgId: dmgMsg.id,
            targetTokId: targetTok.id,
            chosenCoords,
            blockerPx,
            beforeSnap
          };
        }, fixtures);
        tempWeaponId = res.weaponId ?? null;
        blockerTokId = res.blockerTokId ?? null;
        origTargetPos = res.origPos ?? null;
        if (!res.ok) {
          return { status: "fail", reason: res.reason ?? "Blast setup failed.", evidence: res };
        }

        const expDlg = lead.page
          .locator("dialog[open]:not(.closing)")
          .filter({ hasText: /Blast exposure/i })
          .last();
        const settleBtn = expDlg
          .locator('footer button[type="submit"], footer button[data-action="ok"], footer button')
          .filter({ hasText: /Resolve ready targets|Confirm/i })
          .first();
        await settleBtn.click({ timeout: 5000 });
        await lead.page.waitForTimeout(1200);

        const post = await lead.page.evaluate(
          async ({ fx, mId, tId, beforeSnap }) => {
            globalThis.__sc2StopBlastRefusals?.();
            delete globalThis.__sc2StopBlastRefusals;
            if (globalThis.__sc2BlastRejHandler) {
              window.removeEventListener("unhandledrejection", globalThis.__sc2BlastRejHandler);
              delete globalThis.__sc2BlastRejHandler;
            }
            const capturedRefusals = [
              ...(globalThis.__sc2BlastRefusals ?? []),
              ...(globalThis.__sc2BlastRejects ?? [])
            ];
            delete globalThis.__sc2BlastRefusals;
            delete globalThis.__sc2BlastRejects;
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const targetTok = scene.tokens.get(tId);
            const { openBlast } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
            const postSession = g.messages.get(mId)?.flags?.spycraft2?.stagedBlast
              ? await openBlast(g.messages.get(mId)).catch(() => null)
              : null;
            const postEntries = postSession ? ((await postSession.journal.readAll())?.entries ?? {}) : {};
            const targetIdx = postSession
              ? postSession.data.frozen.targets.findIndex(t => t.tokenUuid === targetTok.uuid)
              : -1;
            const targetEntryState = targetIdx >= 0 ? (postEntries[`target-${targetIdx}`]?.state ?? null) : null;
            const afterSnap = {
              x: targetTok.x,
              y: targetTok.y,
              vit: targetTok.actor?.system?.vitality?.value ?? null,
              wnd: targetTok.actor?.system?.wounds?.value ?? null,
              acc: targetTok.actor?.system?.damageTrack?.accumulated ?? 0
            };
            const zeroWrites =
              beforeSnap.x === afterSnap.x &&
              beforeSnap.y === afterSnap.y &&
              beforeSnap.vit === afterSnap.vit &&
              beforeSnap.wnd === afterSnap.wnd &&
              beforeSnap.acc === afterSnap.acc;
            const notSettled = targetEntryState !== "complete";
            const { lastRefusalMessage, refusalCount } = await import("/systems/spycraft2/module/error-notices.mjs");
            const activeNotifs = [...document.querySelectorAll("#notifications .notification")].map(
              n => n.textContent?.trim() ?? ""
            );
            const cardFeedback = [
              ...document.querySelectorAll(`.chat-message[data-message-id="${mId}"] .sc2-action-feedback`)
            ].map(el => el.textContent?.trim() ?? "");
            const allRefusals = [
              ...capturedRefusals,
              ...cardFeedback,
              ...(lastRefusalMessage() ? [lastRefusalMessage()] : []),
              ...activeNotifs
            ];
            const refused = allRefusals.some(n => /changed|review|occupied|escape|paused|footprint/i.test(n));
            const openDlgs = [...document.querySelectorAll("dialog[open]:not(.closing)")].map(d =>
              d.outerHTML.slice(0, 400)
            );
            return {
              ok: refused && notSettled && zeroWrites,
              refused,
              notSettled,
              targetEntryState,
              cardFeedback,
              refusalCount: refusalCount(),
              lastRefusal: lastRefusalMessage(),
              activeNotifs,
              capturedRefusals,
              zeroWrites,
              openDlgs
            };
          },
          { fx: fixtures, mId: res.dmgMsgId, tId: res.targetTokId, beforeSnap: res.beforeSnap }
        );
        return {
          status: post.ok ? "pass" : "fail",
          reason: post.ok
            ? ""
            : `Real Blast occupied square not refused cleanly (${JSON.stringify({ ...res, ...post })}).`,
          evidence: { ...res, ...post }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, wId, bId, pos }) => {
              const g = globalThis.game;
              const scene = g.scenes.get(fx.scenes.tactical);
              if (bId) await scene?.deleteEmbeddedDocuments("Token", [bId]).catch(() => {});
              if (wId)
                await g.actors
                  .get(fx.npcs.special)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              const tok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.npcs.gradedStandard);
              if (tok && pos) await tok.update(pos, { animate: false, teleport: true });
            },
            { fx: fixtures, wId: tempWeaponId, bId: blockerTokId, pos: origTargetPos }
          )
          .catch(() => {});
      }
    }
  );

  // 8. Opposed maneuver displacement: real UI Bull Rush (attacker, defender, Compare, Apply Bull Rush) against wall, occupied, and open squares
  await runCheck(
    report,
    only,
    {
      id: "g3-opposed-maneuver-displacement",
      title: "Real UI Bull Rush (Compare + Apply) blocks on real wall & occupied square and displaces on open square"
    },
    async () => {
      let origAtk = null;
      let origDef = null;
      let blockerId = null;
      try {
        await closeOpenWindows(lead.page);
        const orig = await lead.page.evaluate(fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const a = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const d = [...scene.tokens].find(t => t.actorId === fx.p2SampleId);
          if (!a || !d) return null;
          return {
            atkId: a.id,
            defId: d.id,
            atk: { x: a.x, y: a.y, elevation: a.elevation ?? 0 },
            def: { x: d.x, y: d.y, elevation: d.elevation ?? 0 }
          };
        }, fixtures);
        if (!orig) return { status: "fail", reason: "Precondition not observed: missing Bull Rush tokens." };
        origAtk = orig.atk;
        origDef = orig.def;

        const runBullRushCase = async ({ label, atkPos, defPos, blockerPos = null, expectBlocked }) => {
          let createdBlockerId = null;
          try {
            // Position tokens and optional blocker
            const placed = await lead.page.evaluate(
              async ({ fx, aId, dId, aPos, dPos, bPos }) => {
                const g = globalThis.game;
                const scene = g.scenes.get(fx.scenes.tactical);
                const aTok = scene.tokens.get(aId);
                const dTok = scene.tokens.get(dId);
                await aTok.update({ ...aPos, elevation: 0 }, { animate: false, teleport: true });
                await dTok.update({ ...dPos, elevation: 0 }, { animate: false, teleport: true });
                if (dTok.actor?.statuses?.has?.("sprawled")) {
                  await dTok.actor.toggleStatusEffect("sprawled", { active: false });
                }
                let bId = null;
                if (bPos) {
                  const [b] = await scene.createEmbeddedDocuments("Token", [
                    {
                      actorId: fx.npcs.ungradedStandard,
                      actorLink: false,
                      name: "Gate 3 Bull Rush Blocker",
                      x: bPos.x,
                      y: bPos.y,
                      elevation: 0,
                      disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
                    }
                  ]);
                  bId = b.id;
                }
                await new Promise(r => setTimeout(r, 250));
                return { bId, atkActorUuid: aTok.actor.uuid, defActorUuid: dTok.actor.uuid };
              },
              { fx: fixtures, aId: orig.atkId, dId: orig.defId, aPos: atkPos, dPos: defPos, bPos: blockerPos }
            );
            createdBlockerId = placed.bId;
            blockerId = createdBlockerId;

            // 1. Attacker rolls Bull Rush (Athletics, forced d20 = 18)
            await setForcedD20(lead.page, 18);
            const atkMsgId = await lead.page.evaluate(
              async ({ fx, defUuid }) => {
                const g = globalThis.game;
                const atk = g.actors.get(fx.p1SampleId);
                const before = new Set([...g.messages.keys()]);
                await atk.rollSkill("athletics", null, {
                  quick: true,
                  check: "bull-rush",
                  bullRushAttackOpponentUuid: defUuid,
                  bullRushAttackOnFootConfirmed: true,
                  bullRushAttackDistanceFeet: 5
                });
                const m = [...g.messages.values()]
                  .reverse()
                  .find(msg => !before.has(msg.id) && msg.flags?.spycraft2?.bullRushAttack);
                return m?.id ?? null;
              },
              { fx: fixtures, defUuid: placed.defActorUuid }
            );

            // 2. Defender rolls Resist Bull Rush (Athletics, forced d20 = 2)
            await setForcedD20(lead.page, 2);
            const defMsgId = await lead.page.evaluate(
              async ({ fx, dId, atkUuid }) => {
                const g = globalThis.game;
                const def = g.scenes.get(fx.scenes.tactical).tokens.get(dId).actor;
                const before = new Set([...g.messages.keys()]);
                await def.rollSkill("athletics", null, {
                  quick: true,
                  check: "resist-bull-rush",
                  bullRushOpponentUuid: atkUuid
                });
                const m = [...g.messages.values()]
                  .reverse()
                  .find(msg => !before.has(msg.id) && msg.flags?.spycraft2?.bullRushDefense);
                return m?.id ?? null;
              },
              { fx: fixtures, dId: orig.defId, atkUuid: placed.atkActorUuid }
            );
            await clearForcedD20(lead.page);
            if (!atkMsgId || !defMsgId) {
              return { ok: false, label, reason: `Missing Bull Rush cards (atk=${atkMsgId}, def=${defMsgId}).` };
            }
            await lead.page.waitForTimeout(450);

            // 3. Click real "Compare with an opposing check" button on attacker's card and submit the Compare dialog
            const compareBtn = lead.page
              .locator(`.chat-message[data-message-id="${atkMsgId}"] button`)
              .filter({ hasText: /Compare with an opposing check/i })
              .first();
            if ((await compareBtn.count()) === 0) {
              return { ok: false, label, reason: "Compare button missing on Bull Rush attack card." };
            }
            await compareBtn.click({ timeout: 5000 });
            const cmpSubmit = lead.page
              .locator('dialog[open] footer button[type="submit"], dialog[open] footer button')
              .filter({ hasText: /Compare/i })
              .first();
            await cmpSubmit.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
            if ((await cmpSubmit.count()) === 0) {
              return { ok: false, label, reason: "Compare dialog did not open." };
            }
            // Select the defender's message in the Compare dialog
            await lead.page.evaluate(dMsgId => {
              const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
              const sel = dlg?.querySelector("select");
              if (sel) {
                const opt = [...sel.options].find(o => o.value.includes(dMsgId));
                if (opt) {
                  sel.value = opt.value;
                  sel.dispatchEvent(new Event("change", { bubbles: true }));
                }
              }
            }, defMsgId);
            await cmpSubmit.click({ timeout: 5000 });
            await lead.page.waitForTimeout(550);

            // 4. Click real "Apply Bull Rush" button on attacker's card and submit the confirmation dialog
            const applyBtn = lead.page
              .locator(`.chat-message[data-message-id="${atkMsgId}"] button`)
              .filter({ hasText: /Apply Bull Rush/i })
              .first();
            if ((await applyBtn.count()) === 0) {
              return { ok: false, label, reason: "'Apply Bull Rush' button missing after Compare." };
            }
            await lead.page.evaluate(async () => {
              const { onRefusal } = await import("/systems/spycraft2/module/error-notices.mjs");
              globalThis.__sc2BullRushNotifs = [];
              globalThis.__sc2StopBullRushRefusals?.();
              globalThis.__sc2StopBullRushRefusals = onRefusal(msg => {
                globalThis.__sc2BullRushNotifs.push(String(msg));
              });
            });
            await applyBtn.click({ timeout: 5000 });
            const applyDlg = lead.page
              .locator("dialog[open]:not(.closing)")
              .filter({ hasText: /Apply Bull Rush/i })
              .last();
            await applyDlg.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
            const applyOk = applyDlg.locator('footer button[data-action="ok"]').first();
            if ((await applyOk.count()) === 0) {
              return { ok: false, label, reason: "'Apply Bull Rush' confirmation dialog did not open." };
            }
            await applyOk.evaluate(btn => btn.click());
            await lead.page
              .waitForFunction(
                ({ mId, blocked }) => {
                  const msg = globalThis.game.messages.get(mId);
                  const fb = document.querySelector(`.chat-message[data-message-id="${mId}"] .sc2-action-feedback`);
                  if (blocked) return Boolean(fb?.textContent?.trim());
                  return msg?.flags?.spycraft2?.rushGroup?.state === "applied";
                },
                { mId: atkMsgId, blocked: expectBlocked },
                { timeout: 6000 }
              )
              .catch(() => {});
            await lead.page.waitForTimeout(300);

            const afterPos = await lead.page.evaluate(
              ({ fx, aId, dId, mId }) => {
                globalThis.__sc2StopBullRushRefusals?.();
                delete globalThis.__sc2StopBullRushRefusals;
                const scene = globalThis.game.scenes.get(fx.scenes.tactical);
                const a = scene.tokens.get(aId);
                const d = scene.tokens.get(dId);
                const msg = globalThis.game.messages.get(mId);
                const cardFeedback = [
                  ...document.querySelectorAll(`.chat-message[data-message-id="${mId}"] .sc2-action-feedback`)
                ].map(el => el.textContent?.trim() ?? "");
                const notifs = [...(globalThis.__sc2BullRushNotifs ?? []), ...cardFeedback];
                delete globalThis.__sc2BullRushNotifs;
                return {
                  atk: { x: a._source?.x ?? a.x, y: a._source?.y ?? a.y },
                  def: { x: d._source?.x ?? d.x, y: d._source?.y ?? d.y },
                  defSprawled: Boolean(d.actor?.statuses?.has?.("sprawled")),
                  rushGroup: msg?.flags?.spycraft2?.rushGroup ?? null,
                  obstructedNotif: notifs.some(n => /obstructed|collision|blocked|cannot|wall|occupied/i.test(n)),
                  notifs
                };
              },
              { fx: fixtures, aId: orig.atkId, dId: orig.defId, mId: atkMsgId }
            );

            if (expectBlocked) {
              const stayedPut =
                afterPos.atk.x === atkPos.x &&
                afterPos.atk.y === atkPos.y &&
                afterPos.def.x === defPos.x &&
                afterPos.def.y === defPos.y;
              return { ok: stayedPut && afterPos.obstructedNotif, label, stayedPut, afterPos };
            }
            const pushed = afterPos.def.x > defPos.x && afterPos.atk.x > atkPos.x && afterPos.defSprawled;
            return { ok: pushed, label, pushed, afterPos };
          } finally {
            await clearForcedD20(lead.page).catch(() => {});
            await closeOpenWindows(lead.page).catch(() => {});
            if (createdBlockerId) {
              await lead.page
                .evaluate(
                  async ({ fx, bId }) =>
                    globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [bId]),
                  { fx: fixtures, bId: createdBlockerId }
                )
                .catch(() => {});
              blockerId = null;
            }
          }
        };

        // Case 1: Real sight+move wall at x=1200 blocks push from (1100,600) -> (1200,600)
        const wallCase = await runBullRushCase({
          label: "real-wall-blocked",
          atkPos: { x: 1000, y: 600 },
          defPos: { x: 1100, y: 600 },
          expectBlocked: true
        });
        // Case 2: Real blocker token at (300,100) on the open y=100 row (no wall) blocks push from (200,100) -> (300,100)
        const occupiedCase = await runBullRushCase({
          label: "occupied-square-blocked",
          atkPos: { x: 100, y: 100 },
          defPos: { x: 200, y: 100 },
          blockerPos: { x: 300, y: 100 },
          expectBlocked: true
        });
        // Case 3: Open row at y=100 (x=300..1100 completely clear) allows real multi-square displacement & Sprawled
        const openCase = await runBullRushCase({
          label: "open-square-displaced",
          atkPos: { x: 100, y: 100 },
          defPos: { x: 200, y: 100 },
          expectBlocked: false
        });

        const ok = wallCase.ok && occupiedCase.ok && openCase.ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real UI Bull Rush failed (wall=${wallCase.ok}, occupied=${occupiedCase.ok}, open=${openCase.ok}).`,
          evidence: { wallCase, occupiedCase, openCase }
        };
      } finally {
        await lead.page
          .evaluate(
            async ({ fx, bId, aPos, dPos }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              if (bId) await scene?.deleteEmbeddedDocuments("Token", [bId]).catch(() => {});
              const a = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.p1SampleId);
              const d = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.p2SampleId);
              if (a && aPos) await a.update(aPos, { animate: false, teleport: true });
              if (d && dPos) await d.update(dPos, { animate: false, teleport: true });
              if (d?.actor?.statuses?.has?.("sprawled")) {
                await d.actor.toggleStatusEffect("sprawled", { active: false });
              }
            },
            { fx: fixtures, bId: blockerId, aPos: origAtk, dPos: origDef }
          )
          .catch(() => {});
      }
    }
  );

  // 9. Simultaneous 2-GC races: turn advance (exact delta 1), GC dice spend race (exact pool 0), settlement & Undo races + Player1/Player2 visible payloads
  await runCheck(
    report,
    only,
    {
      id: "g3-two-gc-concurrent-races",
      title:
        "Simultaneous 2-GC turn, GC-die spend, settlement, and Undo races serialize with exact state and player visibility"
    },
    async () => {
      let origGcDice = null;
      let origTurn = null;
      try {
        await closeOpenWindows(gc1.page);
        await closeOpenWindows(gc2.page);
        const leadCheck = await detectLeadPair(gc1, gc2);
        const singleLead = Boolean(leadCheck.leadMeta.isLead && !leadCheck.standbyMeta.isLead);

        // --- A. Turn-advance race: both GCs invoke combat.nextTurn simultaneously from turn T -> exact delta === 1 ---
        const beforeTurn = await gc1.page.evaluate(cid => {
          const c = globalThis.game.combats.get(cid);
          return { round: c.round, turn: c.turn, len: c.turns.length };
        }, fixtures.combatId);
        origTurn = beforeTurn.turn;

        await Promise.all([
          gc1.page.evaluate(
            cid => globalThis.game.combats.get(cid).nextTurn({ spycraft2Checked: true }),
            fixtures.combatId
          ),
          gc2.page.evaluate(
            cid => globalThis.game.combats.get(cid).nextTurn({ spycraft2Checked: true }),
            fixtures.combatId
          )
        ]);
        await gc1.page.waitForTimeout(450);
        const [afterTurn1, afterTurn2] = await Promise.all([
          gc1.page.evaluate(cid => {
            const c = globalThis.game.combats.get(cid);
            return { round: c.round, turn: c.turn };
          }, fixtures.combatId),
          gc2.page.evaluate(cid => {
            const c = globalThis.game.combats.get(cid);
            return { round: c.round, turn: c.turn };
          }, fixtures.combatId)
        ]);
        const turnDelta = (afterTurn1.round - beforeTurn.round) * beforeTurn.len + (afterTurn1.turn - beforeTurn.turn);
        // True concurrent nextTurn from the same turn T computes T+1 on both clients -> exact delta === 1 & identical state.
        const turnRaceOk =
          turnDelta === 1 && afterTurn1.round === afterTurn2.round && afterTurn1.turn === afterTurn2.turn;

        // --- B. GC action-die spend race: pool = 1, both GCs race to spend 1 die -> strictly 1 succeeds, balance === 0 ---
        origGcDice = await lead.page.evaluate(async () => {
          const g = globalThis.game;
          const prev = structuredClone(g.settings.get("spycraft2", "gcActionDice"));
          await g.settings.set("spycraft2", "gcActionDice", { ...(prev ?? {}), value: 1 });
          return prev;
        });
        await gc1.page.waitForTimeout(300);

        const raceSpend = page =>
          page.evaluate(async () => {
            const { spendGCDice } = await import("/systems/spycraft2/module/services/gc-dice.mjs");
            try {
              await spendGCDice(1, async () => true, { purpose: "2-GC concurrent spend race" });
              return { ok: true };
            } catch (err) {
              return { ok: false, reason: err?.message ?? String(err) };
            }
          });
        const [spend1, spend2] = await Promise.all([raceSpend(gc1.page), raceSpend(gc2.page)]);
        const gcDiceAfter = await lead.page.evaluate(async () => {
          const { gcDiceStatus } = await import("/systems/spycraft2/module/services/gc-dice.mjs");
          return gcDiceStatus().value;
        });
        const spendSucceeded = [spend1, spend2].filter(r => r.ok).length;
        const spendRefused = [spend1, spend2].filter(r => !r.ok).length;
        const spendRaceOk = spendSucceeded === 1 && spendRefused === 1 && gcDiceAfter === 0;

        // --- C. Simultaneous Resolve + Undo race: BOTH clicks delivered (zero swallowed catches), exact ammo/target/journal & P1/P2 visibility ---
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
        if (!rolled.msgId)
          return { status: "fail", reason: "Precondition not observed: 2-GC attack card did not post." };
        await gc1.page.waitForTimeout(450);
        await gc2.page.waitForTimeout(450);

        const preSettle = await lead.page.evaluate(
          async ({ fx, tId }) => {
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const g = globalThis.game;
            const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
            const atk = g.actors.get(fx.npcs.special);
            const tgt = g.scenes.get(fx.scenes.tactical).tokens.get(tId)?.actor;
            return {
              journalKeys: Object.keys(entries),
              msgIds: [...g.messages.keys()],
              ammo: [...(atk?.items ?? [])]
                .filter(i => i.type === "weapon")
                .map(w => ({ id: w.id, loaded: w.system?.shotsLoaded ?? null })),
              tgtVit: tgt?.system?.vitality?.value ?? null,
              tgtWnd: tgt?.system?.wounds?.value ?? null
            };
          },
          { fx: fixtures, tId: tgtTokId }
        );

        const deliverClick = (page, msgId, textRegex) =>
          page.evaluate(
            ({ mId, rx }) => {
              const card = document.querySelector(`.chat-message[data-message-id="${mId}"]`);
              const re = new RegExp(rx, "i");
              const btn = [...(card?.querySelectorAll("button") ?? [])].find(b => re.test(b.textContent ?? ""));
              if (!btn) return { delivered: false, found: false };
              let delivered = false;
              const onCap = () => {
                delivered = true;
              };
              btn.addEventListener("click", onCap, { capture: true });
              try {
                btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
              } finally {
                btn.removeEventListener("click", onCap, { capture: true });
              }
              return { delivered, found: true };
            },
            { mId: msgId, rx: textRegex }
          );

        const [gc1Resolve, gc2Resolve] = await Promise.all([
          deliverClick(gc1.page, rolled.msgId, "Resolve"),
          deliverClick(gc2.page, rolled.msgId, "Resolve")
        ]);
        await lead.page.evaluate(
          async ({ mId, prevKeys }) => {
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const prev = new Set(prevKeys);
            for (let i = 0; i < 40; i++) {
              const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
              const added = Object.keys(entries).filter(k => !prev.has(k));
              if (
                Boolean(globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution) &&
                added.length > 0 &&
                added.every(k => entries[k]?.state === "complete")
              ) {
                return;
              }
              await new Promise(r => setTimeout(r, 150));
            }
          },
          { mId: rolled.msgId, prevKeys: preSettle.journalKeys }
        );
        await gc1.page.waitForTimeout(200);

        const postSettle = await lead.page.evaluate(
          async ({ fx, mId, tId, prevKeys, prevMsgIds }) => {
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const g = globalThis.game;
            const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
            const prevKeySet = new Set(prevKeys);
            const newKeys = Object.keys(entries).filter(k => !prevKeySet.has(k));
            const prevMsgSet = new Set(prevMsgIds);
            const undoMsg = [...g.messages.values()]
              .reverse()
              .find(m => !prevMsgSet.has(m.id) && m.flags?.spycraft2?.undo);
            const atk = g.actors.get(fx.npcs.special);
            const tgt = g.scenes.get(fx.scenes.tactical).tokens.get(tId)?.actor;
            return {
              resolved: Boolean(g.messages.get(mId)?.flags?.spycraft2?.attackResolution),
              newJournalKeys: newKeys,
              entryState: newKeys.length === 1 ? (entries[newKeys[0]]?.state ?? null) : null,
              undoMsgId: undoMsg?.id ?? null,
              ammo: [...(atk?.items ?? [])]
                .filter(i => i.type === "weapon")
                .map(w => ({ id: w.id, loaded: w.system?.shotsLoaded ?? null })),
              tgtVit: tgt?.system?.vitality?.value ?? null,
              tgtWnd: tgt?.system?.wounds?.value ?? null
            };
          },
          {
            fx: fixtures,
            mId: rolled.msgId,
            tId: tgtTokId,
            prevKeys: preSettle.journalKeys,
            prevMsgIds: preSettle.msgIds
          }
        );

        // Recipient-visible payload check on Player1 and Player2
        const [p1Cards, p2Cards] = await Promise.all([
          captureRecipientCards(p1Page, [rolled.msgId]),
          captureRecipientCards(p2Page, [rolled.msgId])
        ]);
        const playersAgree =
          p1Cards[0]?.inDom &&
          p2Cards[0]?.inDom &&
          p1Cards[0]?.resolved === true &&
          p2Cards[0]?.resolved === true &&
          p1Cards[0]?.rollTotal === p2Cards[0]?.rollTotal;

        const settleRaceOk =
          gc1Resolve.delivered &&
          gc2Resolve.delivered &&
          postSettle.resolved &&
          postSettle.newJournalKeys.length === 1 &&
          postSettle.entryState === "complete" &&
          JSON.stringify(preSettle.ammo) === JSON.stringify(postSettle.ammo) &&
          preSettle.tgtVit === postSettle.tgtVit &&
          preSettle.tgtWnd === postSettle.tgtWnd &&
          playersAgree;

        // Simultaneous Undo race: run withUndo from Player1 so the Undo card is whispered to BOTH GCs (module/apps/undo.mjs:640)
        const undoSetup = await p1Page.evaluate(async fx => {
          const { withUndo } = await import("/systems/spycraft2/module/apps/undo.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          const origVit = Number(actor.system.vitality.value);
          const prevIds = new Set([...g.messages.keys()]);
          await withUndo([actor], "2-GC Undo Race", async () => {
            await actor.update({ "system.vitality.value": origVit - 3 });
          });
          const uMsg = [...g.messages.values()].reverse().find(m => !prevIds.has(m.id) && m.flags?.spycraft2?.undo);
          return { origVit, undoMsgId: uMsg?.id ?? null };
        }, fixtures);
        if (undoSetup.undoMsgId) {
          await Promise.all([
            gc1.page
              .locator(`.chat-message[data-message-id="${undoSetup.undoMsgId}"] button`)
              .filter({ hasText: /Undo/i })
              .first()
              .waitFor({ state: "visible", timeout: 6000 })
              .catch(() => {}),
            gc2.page
              .locator(`.chat-message[data-message-id="${undoSetup.undoMsgId}"] button`)
              .filter({ hasText: /Undo/i })
              .first()
              .waitFor({ state: "visible", timeout: 6000 })
              .catch(() => {})
          ]);
        }
        const [gc1Undo, gc2Undo] = await Promise.all([
          deliverClick(gc1.page, undoSetup.undoMsgId, "Undo"),
          deliverClick(gc2.page, undoSetup.undoMsgId, "Undo")
        ]);
        await gc1.page.waitForTimeout(800);
        const afterUndo = await lead.page.evaluate(
          ({ fx, uId }) => {
            const g = globalThis.game;
            return {
              undoDone: g.messages.get(uId)?.flags?.spycraft2?.undo?.done === true,
              vitAfter: Number(g.actors.get(fx.p1SampleId)?.system?.vitality?.value ?? -1)
            };
          },
          { fx: fixtures, uId: undoSetup.undoMsgId }
        );
        const undoRaceOk =
          Boolean(undoSetup.undoMsgId) &&
          gc1Undo.delivered &&
          gc2Undo.delivered &&
          afterUndo.undoDone &&
          afterUndo.vitAfter === undoSetup.origVit;

        const ok = singleLead && turnRaceOk && spendRaceOk && settleRaceOk && undoRaceOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `2-GC race failure (singleLead=${singleLead}, turnRaceOk=${turnRaceOk} [delta=${turnDelta}], spendRaceOk=${spendRaceOk} [succeeded=${spendSucceeded}, refused=${spendRefused}, after=${gcDiceAfter}], settleRaceOk=${settleRaceOk}, undoRaceOk=${undoRaceOk}).`,
          evidence: {
            singleLead,
            turnDelta,
            spend1,
            spend2,
            gcDiceAfter,
            gc1Resolve,
            gc2Resolve,
            postSettle,
            p1Cards,
            p2Cards,
            gc1Undo,
            gc2Undo,
            afterUndo
          }
        };
      } finally {
        await clearForcedD20(lead.page).catch(() => {});
        if (origGcDice !== null) {
          await lead.page
            .evaluate(prev => globalThis.game.settings.set("spycraft2", "gcActionDice", prev), origGcDice)
            .catch(() => {});
        }
        if (Number.isInteger(origTurn)) {
          await lead.page
            .evaluate(({ cid, t }) => globalThis.game.combats.get(cid)?.update({ turn: t }), {
              cid: fixtures.combatId,
              t: origTurn
            })
            .catch(() => {});
        }
      }
    }
  );

  // 12. Lead disconnect mid-write: close lead GC right after Resolve is clicked (mid-flight), standby promotes & verifies single outcome + P1/P2 visibility
  await runCheck(
    report,
    only,
    {
      id: "g3-lead-disconnect-mid-write",
      title:
        "Lead GC disconnects right after clicking Resolve; standby promotes and ensures single outcome & player parity"
    },
    async () => {
      const disconnectedWasGc1 = lead === gc1;
      const disconnectedUsername = disconnectedWasGc1 ? FIXTURE_NAMES.gc1 : FIXTURE_NAMES.gc2;
      const disconnectedClientName = disconnectedWasGc1 ? FIXTURE_NAMES.gc1 : FIXTURE_NAMES.gc2;
      let closedLead = false;
      try {
        const tgtTokId = await lead.page.evaluate(
          fx =>
            [...globalThis.game.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.npcs.gradedStandard)
              ?.id ?? null,
          fixtures
        );
        await setForcedD20(lead.page, 14);
        const rolled = await rollRealAttack(lead.page, {
          attackerId: fixtures.npcs.special,
          targetTokenId: tgtTokId
        });
        await clearForcedD20(lead.page);
        if (!rolled.msgId) {
          return { status: "fail", reason: "Precondition not observed: attack card did not post before failover." };
        }
        await standby.page.waitForTimeout(450);

        const preSnap = await standby.page.evaluate(
          async ({ fx, mId }) => {
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const g = globalThis.game;
            const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
            const msg = g.messages.get(mId);
            const atk = g.actors.get(fx.npcs.special);
            return {
              origTotal: msg?.rolls?.[0]?.total ?? null,
              journalKeys: Object.keys(entries),
              ammo: [...(atk?.items ?? [])]
                .filter(i => i.type === "weapon")
                .map(w => ({ id: w.id, loaded: w.system?.shotsLoaded ?? null }))
            };
          },
          { fx: fixtures, mId: rolled.msgId }
        );
        const [p1Before, p2Before] = await Promise.all([
          captureRecipientCards(p1Page, [rolled.msgId]),
          captureRecipientCards(p2Page, [rolled.msgId])
        ]);

        // Click Resolve on lead GC and IMMEDIATELY close lead.context mid-flight (~20ms later, before settlement finishes!)
        const resolveBtn = lead.page
          .locator(`.chat-message[data-message-id="${rolled.msgId}"] button.sc2-primary-action`)
          .filter({ hasText: /Resolve/i })
          .first();
        if ((await resolveBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Resolve button missing on lead GC." };
        }
        void resolveBtn.click({ timeout: 5000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 20));
        await lead.context.close();
        closedLead = true;

        // Wait for standby GC to promote to active lead GM (bounded async poll inside evaluate)
        await standby.page.evaluate(async () => {
          const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
          for (let i = 0; i < 100; i++) {
            if (isLeadGM() === true) return;
            await new Promise(r => setTimeout(r, 150));
          }
          throw new Error("Standby GC did not promote to active lead GM within 15s.");
        });
        await standby.page.waitForTimeout(500);

        // If the interrupted mid-write did not finish settling, standby completes settlement once.
        const midResolved = await standby.page.evaluate(
          mId => Boolean(globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution),
          rolled.msgId
        );
        let standbyCompleted = false;
        if (!midResolved) {
          const standbyBtn = standby.page
            .locator(`.chat-message[data-message-id="${rolled.msgId}"] button.sc2-primary-action`)
            .filter({ hasText: /Resolve/i })
            .first();
          if ((await standbyBtn.count()) === 0) {
            return {
              status: "fail",
              reason: "Precondition not observed: Resolve button missing on promoted standby GC."
            };
          }
          await standbyBtn.click({ timeout: 5000 });
          standbyCompleted = true;
          await standby.page.waitForTimeout(900);
        }

        const failover = await standby.page.evaluate(
          async ({ fx, mId, prevKeys, origTotal }) => {
            const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
            const { getOperationJournal } = await import("/systems/spycraft2/module/services/operation-journal.mjs");
            const g = globalThis.game;
            const entries = ((await getOperationJournal().readAll()) ?? {}).entries ?? {};
            const prevSet = new Set(prevKeys);
            const newKeys = Object.keys(entries).filter(k => !prevSet.has(k));
            const msg = g.messages.get(mId);
            const atk = g.actors.get(fx.npcs.special);
            return {
              isLead: isLeadGM(),
              resolved: Boolean(msg?.flags?.spycraft2?.attackResolution),
              rollTotalAfter: msg?.rolls?.[0]?.total ?? null,
              rollUnchanged: (msg?.rolls?.[0]?.total ?? null) === origTotal,
              journalEntryCount: newKeys.length,
              newJournalKeys: newKeys,
              ammoAfter: [...(atk?.items ?? [])]
                .filter(i => i.type === "weapon")
                .map(w => ({ id: w.id, loaded: w.system?.shotsLoaded ?? null }))
            };
          },
          { fx: fixtures, mId: rolled.msgId, prevKeys: preSnap.journalKeys, origTotal: preSnap.origTotal }
        );
        const [p1After, p2After] = await Promise.all([
          captureRecipientCards(p1Page, [rolled.msgId]),
          captureRecipientCards(p2Page, [rolled.msgId])
        ]);

        const playersParity =
          p1Before[0]?.inDom &&
          p2Before[0]?.inDom &&
          p1After[0]?.inDom &&
          p2After[0]?.inDom &&
          p1After[0]?.resolved === true &&
          p2After[0]?.resolved === true &&
          p1After[0]?.rollTotal === preSnap.origTotal &&
          p2After[0]?.rollTotal === preSnap.origTotal;

        const ok =
          failover.isLead &&
          failover.resolved &&
          failover.rollUnchanged &&
          failover.journalEntryCount === 1 &&
          JSON.stringify(preSnap.ammo) === JSON.stringify(failover.ammoAfter) &&
          playersParity;

        return {
          status: ok ? "pass" : "fail",
          reason: ok ? "" : `Lead disconnect mid-write recovery failed (${JSON.stringify(failover)}).`,
          evidence: {
            disconnectedUsername,
            midResolved,
            standbyCompleted,
            preSnap,
            failover,
            p1Before,
            p2Before,
            p1After,
            p2After
          }
        };
      } finally {
        if (closedLead) {
          const reopened = await openClient(browser, {
            baseUrl,
            username: disconnectedUsername,
            clientName: disconnectedClientName,
            report,
            noCanvas: false,
            viewport: { width: 1366, height: 768 }
          });
          await dismissWelcomeTourAndModals(reopened.page);
          await expandSidebar(reopened.page, "chat");
          if (disconnectedWasGc1) gc1 = reopened;
          else gc2 = reopened;
          ({ lead, standby } = await detectLeadPair(gc1, gc2));
          if (handles) Object.assign(handles, { gc1, gc2, lead, standby });
        }
      }
    }
  );

  // 13. Mob reload checkpoints: reload while >= 1 pair is still outstanding, require Resume control, assert exact pair set + P1/P2 visibility + restore initiatives
  await runCheck(
    report,
    only,
    {
      id: "g3-mob-reload-checkpoints",
      title:
        "Mob attack reload mid-batch proves outstanding pairs, requires Resume, and rolls exact pair set with player parity"
    },
    async () => {
      const beforeMsgIds = await lead.page.evaluate(() => [...globalThis.game.messages.keys()]);
      let origGuards = null;
      let origTurn = null;
      try {
        const opened = await lead.page.evaluate(async fx => {
          const { mobAttackDialog } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const prevTurn = combat?.turn ?? null;
          const guardCombatants = [...combat.combatants].filter(c => c.actorId === fx.npcs.gradedStandard);
          const guardToks = [...scene.tokens].filter(t => t.actorId === fx.npcs.gradedStandard);
          const savedGuards = guardCombatants.map(c => {
            const tok = scene.tokens.get(c.tokenId);
            return {
              combatantId: c.id,
              initiative: c.initiative,
              tokenId: tok?.id ?? null,
              x: tok?.x ?? null,
              y: tok?.y ?? null,
              elevation: tok?.elevation ?? 0
            };
          });
          // Put 3 Dock Guards on the SAME initiative Count so mobAttackDialog runs a 3-pair mob batch!
          const mobSize = Math.min(3, guardCombatants.length);
          const sharedInit = Number(guardCombatants[0]?.initiative ?? 15);
          for (const gc of guardCombatants.slice(0, mobSize)) {
            await gc.update({ initiative: sharedInit });
            if (gc.getFlag?.("spycraft2", "actions")) await gc.unsetFlag("spycraft2", "actions");
          }
          combat.setupTurns?.();
          await new Promise(r => setTimeout(r, 200));
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard && !c.isDefeated);
          if (guardIdx >= 0) await combat.update({ turn: guardIdx });
          await new Promise(r => setTimeout(r, 200));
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
              return {
                opened: true,
                prevTurn,
                mobSize,
                expectedTokenIds: guardCombatants.slice(0, mobSize).map(c => c.tokenId),
                savedGuards
              };
            }
          }
          return { opened: false, prevTurn, mobSize, savedGuards };
        }, fixtures);
        origGuards = opened.savedGuards ?? null;
        origTurn = opened.prevTurn ?? null;
        if (!opened.opened) {
          return {
            status: "fail",
            reason: "Precondition not observed: mobAttackDialog did not open for the Dock Guard group.",
            evidence: opened
          };
        }

        // Submit the Mob Attack dialog, then wait ONLY until the 1st attack card posts so >= 1 pair is still outstanding!
        const submitBtn = lead.page
          .locator(
            'dialog[open] footer button[data-action="ok"], dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
          )
          .first();
        await submitBtn.click({ timeout: 5000 });
        await lead.page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return (
                [...globalThis.game.messages.values()].filter(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
                ).length >= 1
              );
            },
            beforeMsgIds,
            { timeout: 10000 }
          )
          .catch(() => {});

        const midBatch = await lead.page.evaluate(
          ({ cid, prev }) => {
            const s = new Set(prev);
            const combat = globalThis.game.combats.get(cid);
            const posted = [...globalThis.game.messages.values()]
              .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")
              .map(m => m.id);
            const mobFlag = combat?.flags?.spycraft2?.mobAttack ?? null;
            return { postedCount: posted.length, postedIds: posted, hasMobFlag: Boolean(mobFlag), mobFlag };
          },
          { cid: fixtures.combatId, prev: beforeMsgIds }
        );
        const [p1Mid, p2Mid] = await Promise.all([
          captureRecipientCards(p1Page, midBatch.postedIds),
          captureRecipientCards(p2Page, midBatch.postedIds)
        ]);

        // Reload immediately to interrupt the mob batch before all pairs finish!
        await lead.page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await lead.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), null, {
          timeout: 45000
        });
        await dismissWelcomeTourAndModals(lead.page);
        await expandSidebar(lead.page, "chat");
        // Re-detect active lead GM after reload (the standby GC promotes while the reloaded client is offline).
        ({ lead, standby } = await detectLeadPair(gc1, gc2));
        if (handles) Object.assign(handles, { gc1, gc2, lead, standby });

        // Re-open mobAttackDialog: if pairs remained outstanding, the Resume dialog MUST appear!
        await lead.page.evaluate(async cid => {
          const { mobAttackDialog } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          void mobAttackDialog(globalThis.game.combats.get(cid));
        }, fixtures.combatId);
        await lead.page.waitForTimeout(700);

        const resumeRadio = lead.page.locator('dialog[open] input[name="recovery"][value="resume"]').first();
        const resumeDialogPresent = (await resumeRadio.count()) > 0;
        if (!resumeDialogPresent) {
          return {
            status: "fail",
            reason: `Precondition not observed: Resume dialog ('recovery=resume') did not appear after reload (preReloadPosted=${midBatch.postedCount}/${opened.mobSize}).`,
            evidence: { opened, midBatch }
          };
        }
        const resumeBtn = lead.page
          .locator(
            'dialog[open] footer button[type="submit"], dialog[open] footer button[data-action="ok"], dialog[open] footer button.sc2-primary-action'
          )
          .first();
        await resumeBtn.click({ timeout: 5000 });
        await lead.page
          .waitForFunction(
            ({ prev, expected }) => {
              const s = new Set(prev);
              return (
                [...globalThis.game.messages.values()].filter(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
                ).length >= expected
              );
            },
            { prev: beforeMsgIds, expected: opened.mobSize },
            { timeout: 12000 }
          )
          .catch(() => {});
        await lead.page.waitForTimeout(500);

        const afterResume = await lead.page.evaluate(
          ({ prev, expectedTokIds }) => {
            const s = new Set(prev);
            const attacks = [...globalThis.game.messages.values()].filter(
              m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
            );
            const tokenIds = attacks.map(m => m.speaker?.token ?? m.flags?.spycraft2?.actorUuid ?? m.id);
            const uniqueTokens = [...new Set(tokenIds)].sort();
            const expectedSorted = [...expectedTokIds].sort();
            return {
              attackCount: attacks.length,
              attackIds: attacks.map(m => m.id),
              uniqueCount: uniqueTokens.length,
              exactPairMatch:
                attacks.length === expectedSorted.length &&
                JSON.stringify(uniqueTokens) === JSON.stringify(expectedSorted)
            };
          },
          { prev: beforeMsgIds, expectedTokIds: opened.expectedTokenIds }
        );
        const [p1After, p2After] = await Promise.all([
          captureRecipientCards(p1Page, afterResume.attackIds),
          captureRecipientCards(p2Page, afterResume.attackIds)
        ]);
        const playersParity =
          p1After.length === opened.mobSize &&
          p2After.length === opened.mobSize &&
          p1After.every(c => c.inDom) &&
          p2After.every(c => c.inDom);

        const ok = resumeDialogPresent && afterResume.exactPairMatch && playersParity;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Mob reload checkpoint failed (resumeDialogPresent=${resumeDialogPresent}, attackCount=${afterResume.attackCount}/${opened.mobSize}, uniqueCount=${afterResume.uniqueCount}, exactPairMatch=${afterResume.exactPairMatch}, playersParity=${playersParity}).`,
          evidence: { opened, midBatch, p1Mid, p2Mid, afterResume, p1After, p2After }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, cid, guards, turn }) => {
              const g = globalThis.game;
              const combat = g.combats.get(cid);
              const scene = g.scenes.get(fx.scenes.tactical);
              if (combat?.flags?.spycraft2?.mobAttack) await combat.unsetFlag("spycraft2", "mobAttack");
              if (Array.isArray(guards)) {
                for (const row of guards) {
                  const c = combat?.combatants.get(row.combatantId);
                  if (c) await c.update({ initiative: row.initiative });
                  const tok = row.tokenId ? scene?.tokens.get(row.tokenId) : null;
                  if (tok && row.x !== null && row.y !== null) {
                    await tok.update(
                      { x: row.x, y: row.y, elevation: row.elevation },
                      { animate: false, teleport: true }
                    );
                  }
                }
                combat?.setupTurns?.();
              }
              if (combat && Number.isInteger(turn)) await combat.update({ turn });
            },
            { fx: fixtures, cid: fixtures.combatId, guards: origGuards, turn: origTurn }
          )
          .catch(() => {});
      }
    }
  );

  // 16. Suppressive Fire crossing & expiry: real placed zone, real token move (miss vs crossing), real combat turn advance expiry
  await runCheck(
    report,
    only,
    {
      id: "g3-suppressive-fire-crossing-expiry",
      title:
        "Real Suppressive Fire zone ignores non-crossing token move, records real crossing move, and expires on real turn advance"
    },
    async () => {
      let tempWeaponId = null;
      let fireCardId = null;
      let regionUuid = null;
      let origTurn = null;
      let origRound = null;
      let origMoverPos = null;
      try {
        await closeOpenWindows(lead.page);
        const setup = await lead.page.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const shooter = g.actors.get(fx.layoutStressAgentId);
          const shooterTok = [...scene.tokens].find(t => t.actorId === fx.layoutStressAgentId);
          const moverTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!shooter || !shooterTok || !moverTok) {
            return { ok: false, reason: "Missing shooter or hostile mover token." };
          }
          const prevTurn = combat.turn;
          const prevRound = combat.round;
          const prevMover = { id: moverTok.id, x: moverTok.x, y: moverTok.y, elevation: moverTok.elevation ?? 0 };
          const shooterIdx = combat.turns.findIndex(c => c.actorId === shooter.id);
          if (shooterIdx >= 0) await combat.update({ turn: shooterIdx });

          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry) return { ok: false, prevTurn, prevRound, prevMover, reason: "Steyr AUG not found." };
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await shooter.createEmbeddedDocuments("Item", [wObj]);

          // Position hostile mover south of the target zone square (shooterTok.x + 200, shooterTok.y)
          const zonePx = { x: shooterTok.x + 200, y: shooterTok.y };
          await moverTok.update(
            { x: zonePx.x - 100, y: zonePx.y + 100, elevation: 0 },
            { animate: false, teleport: true }
          );
          await new Promise(r => setTimeout(r, 200));

          const beforeIds = [...g.messages.keys()];
          // Open the REAL weapon attack dialog and select Suppressive Fire
          void shooter.rollAttack(w, { askContext: true });
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 120));
            const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
            if (dlg) {
              const unified = dlg.querySelector('select[data-sc2-unified-action="true"]');
              if (unified) {
                unified.value = "fire:suppressiveFire";
                unified.dispatchEvent(new Event("change", { bubbles: true }));
              }
              const fireSel = dlg.querySelector('select[name="fireAction"]');
              if (fireSel) {
                fireSel.disabled = false;
                fireSel.value = "suppressiveFire";
                fireSel.dispatchEvent(new Event("change", { bubbles: true }));
              }
              return { ok: true, prevTurn, prevRound, prevMover, weaponId: w.id, zonePx, beforeIds };
            }
          }
          return { ok: false, prevTurn, prevRound, prevMover, weaponId: w.id, reason: "Attack dialog did not open." };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        origTurn = setup.prevTurn ?? null;
        origRound = setup.prevRound ?? null;
        origMoverPos = setup.prevMover ?? null;
        if (!setup.ok)
          return { status: "fail", reason: setup.reason ?? "Failed to open Suppressive Fire dialog.", evidence: setup };

        // Click the real Submit button with Playwright (exercises the #879/#880 dialog-close focus path!)
        const dlgSubmit = lead.page
          .locator("dialog[open]:not(.closing)")
          .last()
          .locator('footer button[data-action="ok"], footer button[type="submit"]:not([data-action="cancel"])')
          .first();
        await dlgSubmit.click({ timeout: 5000 });
        await lead.page
          .locator("dialog[open], dialog.minimizing")
          .first()
          .waitFor({ state: "detached", timeout: 4000 })
          .catch(() => {});
        await lead.page.waitForTimeout(300);

        // Drive pickSquares with real Playwright keyboard input (ArrowRight x2 -> Space -> Enter) onto zonePx!
        await lead.page.bringToFront();
        await lead.page.keyboard.press("ArrowRight");
        await lead.page.keyboard.press("ArrowRight");
        await lead.page.keyboard.press("Space");
        await lead.page.keyboard.press("Enter");
        await lead.page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.suppression?.regionUuid
              );
            },
            setup.beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        await lead.page.waitForTimeout(350);

        const placed = await lead.page.evaluate(prev => {
          const s = new Set(prev);
          const card = [...globalThis.game.messages.values()]
            .reverse()
            .find(m => !s.has(m.id) && m.flags?.spycraft2?.suppression?.regionUuid);
          const f = card?.flags?.spycraft2?.suppression ?? null;
          return {
            ok: Boolean(card && f?.regionUuid),
            fireCardId: card?.id ?? null,
            regionUuid: f?.regionUuid ?? null,
            zonePx: f ? { x: f.x, y: f.y } : null,
            expiresRound: f?.expiresRound ?? null,
            expiresTurn: f?.expiresTurn ?? null
          };
        }, setup.beforeIds);
        fireCardId = placed.fireCardId ?? null;
        regionUuid = placed.regionUuid ?? null;
        if (!placed.ok) {
          return {
            status: "fail",
            reason: "Precondition not observed: Suppressive Fire dialog + square picker did not place a zone.",
            evidence: { setup, placed }
          };
        }
        const activeZonePx = placed.zonePx ?? setup.zonePx;

        // 1. Control: real token move on a MISS path (stays south of the zone square) -> 0 crossers!
        const afterMiss = await lead.page.evaluate(
          async ({ fx, mId, cId, zPx }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(mId);
            await tok.move([{ x: zPx.x + 100, y: zPx.y + 100 }], { animate: false });
            await new Promise(r => setTimeout(r, 500));
            const card = g.messages.get(cId);
            return { crossers: card?.flags?.spycraft2?.suppression?.crossers ?? [] };
          },
          { fx: fixtures, mId: origMoverPos.id, cId: fireCardId, zPx: activeZonePx }
        );

        // 2. Crossing: real token move THROUGH the zone square -> records crosser on the card!
        const afterCross = await lead.page.evaluate(
          async ({ fx, mId, cId, zPx }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(mId);
            // Move into the zone square (zPx.x, zPx.y) and out to (zPx.x, zPx.y - 100)
            await tok.move(
              [
                { x: zPx.x, y: zPx.y },
                { x: zPx.x, y: zPx.y - 100 }
              ],
              { animate: false }
            );
            await new Promise(r => setTimeout(r, 700));
            const card = g.messages.get(cId);
            return {
              crossers: card?.flags?.spycraft2?.suppression?.crossers ?? [],
              regionStillPresent: Boolean(await globalThis.fromUuid(card?.flags?.spycraft2?.suppression?.regionUuid))
            };
          },
          { fx: fixtures, mId: origMoverPos.id, cId: fireCardId, zPx: activeZonePx }
        );

        // 3. Real turn-advance expiry: advance combat to expiresRound first, then to the shooter's turn so
        // fluid-initiative round transitions cannot leave turn < shooterTurn and updateCombat cleans up the Region!
        const afterExpiry = await lead.page.evaluate(
          async ({ cid, rUuid, cId, expRound, expTurn }) => {
            const g = globalThis.game;
            const combat = g.combats.get(cid);
            const tokUuid = g.messages.get(cId)?.flags?.spycraft2?.suppression?.tokenUuid ?? null;
            if (combat.round < expRound) {
              await combat.nextRound();
              await new Promise(r => setTimeout(r, 350));
            }
            const shooterTurn = tokUuid ? combat.turns.findIndex(t => t.token?.uuid === tokUuid) : -1;
            const targetTurn = shooterTurn >= 0 ? shooterTurn : expTurn;
            if (combat.turn !== targetTurn) {
              await combat.update({ turn: targetTurn });
            }
            for (let i = 0; i < 25; i++) {
              await new Promise(r => setTimeout(r, 150));
              const reg = await globalThis.fromUuid(rUuid);
              if (!reg) return { regionRemoved: true, round: combat.round, turn: combat.turn, targetTurn };
            }
            return { regionRemoved: false, round: combat.round, turn: combat.turn, targetTurn };
          },
          {
            cid: fixtures.combatId,
            rUuid: placed.regionUuid,
            cId: fireCardId,
            expRound: placed.expiresRound,
            expTurn: placed.expiresTurn
          }
        );

        const ok =
          afterMiss.crossers.length === 0 &&
          afterCross.crossers.length === 1 &&
          afterCross.regionStillPresent &&
          afterExpiry.regionRemoved;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real Suppressive Fire failed (missCrossers=${afterMiss.crossers.length}, hitCrossers=${afterCross.crossers.length}, activeBeforeExpiry=${afterCross.regionStillPresent}, regionRemoved=${afterExpiry.regionRemoved}).`,
          evidence: { setup, afterMiss, afterCross, afterExpiry }
        };
      } finally {
        await closeOpenWindows(lead.page).catch(() => {});
        await lead.page
          .evaluate(
            async ({ fx, cid, wId, cId, rUuid, mPos, r, t }) => {
              const g = globalThis.game;
              if (rUuid) {
                const reg = await globalThis.fromUuid(rUuid);
                await reg?.delete?.().catch(() => {});
              }
              if (cId)
                await g.messages
                  .get(cId)
                  ?.delete?.()
                  .catch(() => {});
              if (wId)
                await g.actors
                  .get(fx.layoutStressAgentId)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              const scene = g.scenes.get(fx.scenes.tactical);
              if (mPos) {
                await scene?.tokens
                  .get(mPos.id)
                  ?.update({ x: mPos.x, y: mPos.y, elevation: mPos.elevation }, { animate: false, teleport: true });
              }
              const combat = g.combats.get(cid);
              if (combat && Number.isInteger(r) && Number.isInteger(t)) {
                await combat.update({ round: r, turn: t });
                await new Promise(res => setTimeout(res, 400));
              }
            },
            {
              fx: fixtures,
              cid: fixtures.combatId,
              wId: tempWeaponId,
              cId: fireCardId,
              rUuid: regionUuid,
              mPos: origMoverPos,
              r: origRound,
              t: origTurn
            }
          )
          .catch(() => {});
      }
    }
  );

  return { gc1, gc2, lead, standby };
}
