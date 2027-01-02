/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 4 (Part 1 — Player Budgets): Full Interaction Accounting (§3 of #834).
 *
 * Every activation uses real Playwright mouse/keyboard input; every click's effect
 * is confirmed in Foundry documents; missing preconditions always fail.
 */
import { createInteractionCounter, evaluateInteractionBudget } from "../lib/counters.mjs";
import { clearForcedD20, closeOpenWindows, resetFixtureHealth, setForcedD20, unpauseGame } from "../session.mjs";
import {
  clickTracked,
  dragTokenOnCanvas,
  mergeDomIntoCounter,
  readDomAccounting,
  runGate4Check,
  seedRealPriorAttack,
  selectTracked,
  startDomAccounting,
  targetTokenOnCanvas
} from "./gate4-helpers.mjs";

export const GATE4_PLAYER_EXPECTED_CHECK_IDS = Object.freeze([
  "g4-player-plain-skill-check",
  "g4-player-first-gear-skill-check",
  "g4-player-quick-attack-damage",
  "g4-player-fresh-target-attack-damage",
  "g4-player-incoming-defense",
  "g4-player-card-boost",
  "g4-player-critical-apply-and-save",
  "g4-conflict-free-undo",
  "g4-ordinary-movement-and-5ft-step",
  "g4-player-conditions-common-timed-shaken"
]);

export async function runGate4PlayerBudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  // 1. Player: plain skill check (acrobatics specifically, no fallback) from Play sheet (<= 2) + Token HUD (<= 2)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-plain-skill-check",
      title: "Player plain Acrobatics skill check from Play sheet (<= 2) and Token HUD (<= 2) with 0 mandatory scroll"
    },
    async () => {
      const createdIds = [];
      let origPinnedCaptured = false;
      let origPinned = null;
      try {
        await closeOpenWindows(player1Page);
        origPinned = await player1Page.evaluate(
          fx => globalThis.game.actors.get(fx.p1SampleId)?.getFlag("spycraft2", "playSkills") ?? null,
          fixtures
        );
        origPinnedCaptured = true;
        const beforeIds = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          await actor.setFlag("spycraft2", "playSkills", ["acrobatics"]);
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(400);

        const sheetCounter = createInteractionCounter("Player1-sheet-skill");
        await startDomAccounting(player1Page);
        const acroBtn = player1Page
          .locator('.spycraft2.sheet.agent [data-action="rollSkill"][data-skill="acrobatics"]:visible')
          .first();
        if ((await acroBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: visible Acrobatics skill button missing on Agent Play sheet."
          };
        }
        await clickTracked(player1Page, acroBtn, sheetCounter, "sheet-shift-acrobatics", { modifiers: ["Shift"] });
        await player1Page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.skillKey === "acrobatics"
              );
            },
            beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        const sheetDom = await readDomAccounting(player1Page);
        const sheetSnap = mergeDomIntoCounter(sheetCounter, sheetDom);
        const sheetEval = evaluateInteractionBudget(sheetSnap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const sheetPosted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const m = [...globalThis.game.messages.values()]
            .reverse()
            .find(msg => !s.has(msg.id) && msg.flags?.spycraft2?.skillKey === "acrobatics");
          return m ? { id: m.id, skillKey: m.flags?.spycraft2?.skillKey } : null;
        }, beforeIds);
        if (sheetPosted) createdIds.push(sheetPosted.id);

        // Also measure skill check from Token Action HUD (<= 2; required precondition, no fallback)
        await closeOpenWindows(player1Page);
        await player1Page.bringToFront();
        const beforeHudIds = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.document.actorId === fx.p1SampleId);
          globalThis.canvas?.tokens?.activate?.();
          tok?.control?.({ releaseOthers: true });
          if (tok) await globalThis.canvas?.hud?.token?.bind?.(tok);
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(450);

        const hudCounter = createInteractionCounter("Player1-hud-skill");
        await startDomAccounting(player1Page);
        const hudSkillBtn = player1Page.locator('#token-hud button[data-skill="acrobatics"]:visible').first();
        if ((await hudSkillBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return {
            status: "fail",
            reason: "Precondition not observed: pinned Acrobatics skill button missing in Token HUD."
          };
        }
        await clickTracked(player1Page, hudSkillBtn, hudCounter, "hud-shift-skill", { modifiers: ["Shift"] });
        await player1Page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.skillKey === "acrobatics"
              );
            },
            beforeHudIds,
            { timeout: 5000 }
          )
          .catch(() => {});
        const hudDom = await readDomAccounting(player1Page);
        const hudEval = evaluateInteractionBudget(mergeDomIntoCounter(hudCounter, hudDom), {
          maxActivations: 2,
          requireNoMandatoryScroll: true
        });
        const hudPosted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const m = [...globalThis.game.messages.values()]
            .reverse()
            .find(msg => !s.has(msg.id) && msg.flags?.spycraft2?.skillKey === "acrobatics");
          return m ? { id: m.id, skillKey: m.flags?.spycraft2?.skillKey } : null;
        }, beforeHudIds);
        if (hudPosted) createdIds.push(hudPosted.id);

        const hudOk = Boolean(hudPosted) && hudPosted.skillKey === "acrobatics" && Boolean(hudEval?.pass);
        const ok = Boolean(sheetPosted) && sheetEval.pass && hudOk;
        return {
          status: ok ? "pass" : "fail",
          reason: !sheetPosted
            ? "Acrobatics skill card did not post from Play sheet."
            : !sheetEval.pass
              ? sheetEval.violations.join("; ")
              : !hudOk
                ? `Token HUD Acrobatics skill check failed (posted=${Boolean(hudPosted)}, ${hudEval?.violations?.join("; ") ?? ""}).`
                : "",
          evidence: { sheetPosted, sheetEval, hudPosted, hudEval }
        };
      } finally {
        await readDomAccounting(player1Page).catch(() => {});
        await player1Page
          .evaluate(() => {
            globalThis.canvas?.hud?.token?.clear?.();
            globalThis.canvas?.tokens?.releaseAll?.();
          })
          .catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origPinnedCaptured) {
          await gcPage
            .evaluate(
              async ({ fx, prev }) => {
                const a = globalThis.game.actors.get(fx.p1SampleId);
                if (prev === null) await a?.unsetFlag?.("spycraft2", "playSkills");
                else await a?.setFlag?.("spycraft2", "playSkills", prev);
              },
              { fx: fixtures, prev: origPinned }
            )
            .catch(() => {});
        }
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 2. Player: first unanswered gear skill check (<= 3 activations, 0 mandatory scroll)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-first-gear-skill-check",
      title: "Player first unanswered gear skill check fits <= 3 activations and 0 mandatory scroll"
    },
    async () => {
      let postedMsgId = null;
      let origPinnedCaptured = false;
      let origPinned = null;
      try {
        await closeOpenWindows(player1Page);
        origPinned = await player1Page.evaluate(
          fx => globalThis.game.actors.get(fx.p1SampleId)?.getFlag("spycraft2", "playSkills") ?? null,
          fixtures
        );
        origPinnedCaptured = true;
        const beforeIds = await player1Page.evaluate(async fx => {
          const { forgetChoices } = await import("/systems/spycraft2/module/apps/remembered-choices.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          await forgetChoices?.();
          await actor.setFlag("spycraft2", "playSkills", ["electronics"]);
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(400);

        const counter = createInteractionCounter("Player1-gear-skill");
        await startDomAccounting(player1Page);

        const gearSkillBtn = player1Page
          .locator('.spycraft2.sheet.agent [data-action="rollSkill"][data-skill="electronics"]:visible')
          .first();
        if ((await gearSkillBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: visible Electronics skill button missing." };
        }
        await clickTracked(player1Page, gearSkillBtn, counter, "shift-gear-skill", { modifiers: ["Shift"] });

        const micro = player1Page.locator(".sc2-skill-micro:popover-open").last();
        const dlg = player1Page.locator("dialog[open]:not(.closing)").last();
        await Promise.race([
          micro.waitFor({ state: "visible", timeout: 6000 }).catch(() => {}),
          dlg.waitFor({ state: "visible", timeout: 6000 }).catch(() => {})
        ]);
        const microOpened = (await micro.count()) > 0 && (await micro.isVisible().catch(() => false));
        if (microOpened) {
          const haveItBtn = micro.locator(".sc2-skill-micro-actions button").first();
          if ((await haveItBtn.count()) === 0) {
            await readDomAccounting(player1Page);
            return {
              status: "fail",
              reason: "Precondition not observed: answer button missing in Electronics gear micro-popover."
            };
          }
          await clickTracked(player1Page, haveItBtn, counter, "answer-gear-micro");
        } else {
          const dialogOpened = (await dlg.count()) > 0 && (await dlg.isVisible().catch(() => false));
          if (!dialogOpened) {
            await readDomAccounting(player1Page);
            return {
              status: "fail",
              reason: "Precondition not observed: unanswered gear micro-popover or dialog did not open for Electronics."
            };
          }
          const gearSel = dlg.locator('select[name="gearStatus"]').first();
          if ((await gearSel.count()) === 0 || !(await gearSel.isVisible().catch(() => false))) {
            await readDomAccounting(player1Page);
            return {
              status: "fail",
              reason: 'Precondition not observed: select[name="gearStatus"] missing in Electronics gear dialog.'
            };
          }
          await selectTracked(player1Page, gearSel, "available", counter, "select-gear-status");
          const rollBtn = dlg
            .locator('footer button[type="submit"]:not([data-action="cancel"]), footer button[data-action="ok"]')
            .last();
          if ((await rollBtn.count()) === 0) {
            await readDomAccounting(player1Page);
            return { status: "fail", reason: "Precondition not observed: submit button missing in gear skill dialog." };
          }
          await clickTracked(player1Page, rollBtn, counter, "submit-gear-skill");
        }

        await player1Page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.skillKey === "electronics"
              );
            },
            beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        postedMsgId = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.skillKey === "electronics")?.id ?? null
          );
        }, beforeIds);

        const ok = Boolean(postedMsgId) && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !postedMsgId ? "Gear skill check did not post." : evalRes.violations.join("; "),
          evidence: { postedMsgId, ...evalRes }
        };
      } finally {
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origPinnedCaptured) {
          await gcPage
            .evaluate(
              async ({ fx, prev }) => {
                const a = globalThis.game.actors.get(fx.p1SampleId);
                if (prev === null) await a?.unsetFlag?.("spycraft2", "playSkills");
                else await a?.setFlag?.("spycraft2", "playSkills", prev);
              },
              { fx: fixtures, prev: origPinned }
            )
            .catch(() => {});
        }
        if (postedMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), postedMsgId).catch(() => {});
        }
      }
    }
  );

  // 3. Player: quick attack + quick damage from selected target (<= 2 activations, damage card matches this attack & target)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-quick-attack-damage",
      title: "Player quick attack + quick damage from selected target fits <= 2 activations and 0 mandatory scroll"
    },
    async () => {
      const createdIds = [];
      try {
        await closeOpenWindows(player1Page);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const prep = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          const actor = g.actors.get(fx.p1SampleId);
          const weapon = actor.items.find(
            i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? "")) && !/stun/i.test(i.name)
          );
          if (!p1Tok || !tgtTok || !weapon) return null;
          await p1Tok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.actor.update({ "system.defense.misc": -20 });
          if (Number(actor.system?.actionDice?.value ?? 0) < 2) {
            await actor.update({ "system.actionDice.value": 3 });
          }
          return { weaponId: weapon.id, weaponName: weapon.name, tgtTokId: tgtTok.id, tgtActorUuid: tgtTok.actor.uuid };
        }, fixtures);
        if (!prep) return { status: "fail", reason: "Precondition not observed: Player1 weapon or target missing." };

        // Seed a real prior attack on the SAME target (outside the count) so quick attack is on a remembered target!
        await setForcedD20(player1Page, 14);
        const priorId = await seedRealPriorAttack(player1Page, {
          actorId: fixtures.p1SampleId,
          weaponId: prep.weaponId,
          targetTokId: prep.tgtTokId,
          situationalMod: 0,
          gmPage: gcPage
        });
        if (priorId) createdIds.push(priorId);
        await gcPage.evaluate(async fx => {
          const c = globalThis.game.combats.get(fx.combatId)?.turns?.find(t => t.actorId === fx.p1SampleId);
          if (c) await c.unsetFlag("spycraft2", "actions").catch(() => {});
        }, fixtures);

        // Pre-select the target (this row measures from an ALREADY selected target: Attack + Damage <= 2)
        const beforeIds = await player1Page.evaluate(
          async ({ fx, tid }) => {
            const g = globalThis.game;
            const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid);
            tok?.setTarget?.(true, { user: g.user, releaseOthers: true });
            const actor = g.actors.get(fx.p1SampleId);
            await actor.sheet.render({ force: true });
            const scroller = actor.sheet.element?.querySelector?.(".window-content");
            if (scroller) scroller.scrollTop = 0;
            return [...g.messages.keys()];
          },
          { fx: fixtures, tid: prep.tgtTokId }
        );
        await player1Page.waitForTimeout(350);

        const counter = createInteractionCounter("Player1-quick-atk");
        await startDomAccounting(player1Page);

        // 1. Shift-click attack on named weapon
        const atkBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${prep.weaponId}"] [data-action="rollAttack"]`
          )
          .first();
        if ((await atkBtn.count()) === 0) {
          return { status: "fail", reason: `Precondition not observed: ${prep.weaponName} attack button missing.` };
        }
        await clickTracked(player1Page, atkBtn, counter, "shift-attack", { modifiers: ["Shift"] });
        await player1Page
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

        const atkMsg = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const m = [...globalThis.game.messages.values()]
            .reverse()
            .find(msg => !s.has(msg.id) && msg.flags?.spycraft2?.checkKind === "attack");
          return m ? { id: m.id, uuid: m.uuid } : null;
        }, beforeIds);
        if (!atkMsg) return { status: "fail", reason: "Precondition not observed: quick attack card did not post." };
        createdIds.push(atkMsg.id);

        // Independent GC Resolve so Player1's quick damage answers a resolved hit
        const gcRes = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsg.id}"] .sc2-primary-action`)
          .first();
        await gcRes.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await gcRes.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: GC Resolve button missing on attack card." };
        }
        await gcRes.click({ timeout: 5000 });
        await player1Page
          .waitForFunction(
            id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
            atkMsg.id,
            { timeout: 6000 }
          )
          .catch(() => {});

        // 2. Shift-click damage on named weapon
        const dmgBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${prep.weaponId}"] [data-action="rollDamage"]`
          )
          .first();
        if ((await dmgBtn.count()) === 0) {
          return { status: "fail", reason: `Precondition not observed: ${prep.weaponName} damage button missing.` };
        }
        await clickTracked(player1Page, dmgBtn, counter, "shift-damage", { modifiers: ["Shift"] });
        await player1Page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
              );
            },
            beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const dmgCheck = await player1Page.evaluate(
          ({ prev, atkUuid, tgtUuid }) => {
            const s = new Set(prev);
            const dmg = [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (!dmg) return { found: false };
            const src = dmg.flags?.spycraft2?.sourceAttack ?? {};
            return {
              found: true,
              id: dmg.id,
              matchesAttack: src.uuid === atkUuid,
              matchesTarget: src.targetUuid === tgtUuid
            };
          },
          { prev: beforeIds, atkUuid: atkMsg.uuid, tgtUuid: prep.tgtActorUuid }
        );
        if (dmgCheck.id) createdIds.push(dmgCheck.id);

        const ok = dmgCheck.found && dmgCheck.matchesAttack && dmgCheck.matchesTarget && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !dmgCheck.found
            ? "Quick damage card did not post."
            : !dmgCheck.matchesAttack || !dmgCheck.matchesTarget
              ? `Damage card did not match this attack/target (${JSON.stringify(dmgCheck)}).`
              : evalRes.violations.join("; "),
          evidence: { prep, atkMsg, dmgCheck, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 4. Player: fresh-target attack + quick damage (<= 3 activations, real prior attack on target A with +2 mod,
  //    real canvas target B, no dialog on clear map [#902], plus missing-info control where dialog STILL opens)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-fresh-target-attack-damage",
      title: "Player fresh-target attack + quick damage fits <= 3 activations with 0 stale modifiers (#902)"
    },
    async () => {
      const createdIds = [];
      try {
        await closeOpenWindows(player1Page);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const prep = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtA = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          const tgtB = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          const actor = g.actors.get(fx.p1SampleId);
          const weapon = actor.items.find(
            i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? "")) && !/stun/i.test(i.name)
          );
          if (!p1Tok || !tgtA || !tgtB || !weapon) return null;
          await p1Tok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtA.update({ x: 500, y: 1300, elevation: 0 }, { animate: false, teleport: true });
          await tgtB.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtB.actor.update({ "system.defense.misc": -20 });
          return {
            p1TokId: p1Tok.id,
            weaponId: weapon.id,
            weaponName: weapon.name,
            tgtAId: tgtA.id,
            tgtAActorUuid: tgtA.actor.uuid,
            tgtBId: tgtB.id,
            tgtBActorUuid: tgtB.actor.uuid
          };
        }, fixtures);
        if (!prep)
          return { status: "fail", reason: "Precondition not observed: Player1 weapon or targets A/B missing." };

        // Really attack target A first (outside count) with a non-zero situational modifier (+2)!
        await setForcedD20(player1Page, 15);
        const priorId = await seedRealPriorAttack(player1Page, {
          actorId: fixtures.p1SampleId,
          weaponId: prep.weaponId,
          targetTokId: prep.tgtAId,
          situationalMod: 2,
          gmPage: gcPage
        });
        if (!priorId) return { status: "fail", reason: "Precondition not observed: prior attack on target A failed." };
        createdIds.push(priorId);

        await gcPage.evaluate(async fx => {
          const c = globalThis.game.combats.get(fx.combatId)?.turns?.find(t => t.actorId === fx.p1SampleId);
          if (c) await c.unsetFlag("spycraft2", "actions").catch(() => {});
        }, fixtures);
        const beforeIds = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          g.user?.updateTokenTargets?.([]);
          const actor = g.actors.get(fx.p1SampleId);
          await actor.sheet.render({ force: true });
          actor.sheet.setPosition?.({ left: 40, top: 50 });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(350);

        const counter = createInteractionCounter("Player1-fresh-target");
        await startDomAccounting(player1Page);

        // 1. Real canvas targeting gesture on target B
        const tgtRes = await targetTokenOnCanvas(player1Page, prep.tgtBId, counter, "canvas-target-B");
        if (!tgtRes.ok) return { status: "fail", reason: tgtRes.reason };

        // 2. Shift-click attack on named weapon
        const atkBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${prep.weaponId}"] [data-action="rollAttack"]`
          )
          .first();
        if ((await atkBtn.count()) === 0) {
          return {
            status: "fail",
            reason: `Precondition not observed: weapon "${prep.weaponName}" attack button missing.`
          };
        }
        await clickTracked(player1Page, atkBtn, counter, "fresh-shift-attack", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(550);

        let freshDlgInfo = null;
        const atkDlg = player1Page
          .locator(
            'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[data-action="roll"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
          )
          .last();
        if ((await atkDlg.count()) > 0 && (await atkDlg.isVisible().catch(() => false))) {
          freshDlgInfo = await player1Page.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open]:not(.closing)")].at(-1);
            return { title: dlg?.querySelector?.(".window-title")?.textContent?.trim() ?? "" };
          });
          await clickTracked(player1Page, atkDlg, counter, "fresh-attack-dialog-roll");
          await player1Page.waitForTimeout(550);
        }

        const atkMsg = await player1Page.evaluate(
          ({ prev, oldActorUuid, newActorUuid }) => {
            const s = new Set(prev);
            const m = [...globalThis.game.messages.values()]
              .reverse()
              .find(msg => !s.has(msg.id) && msg.flags?.spycraft2?.checkKind === "attack");
            if (!m) return null;
            const fl = String(m.flavor ?? "");
            const ctxTargetUuid = m.flags?.spycraft2?.attackContext?.targetActorUuid ?? null;
            return {
              id: m.id,
              uuid: m.uuid,
              flavor: fl,
              ctxTargetUuid,
              targetsNewTarget: ctxTargetUuid === newActorUuid && ctxTargetUuid !== oldActorUuid,
              leaksOldMod:
                /situational.*\+2|\+2.*situational/i.test(fl) ||
                Number(m.flags?.spycraft2?.situationalModifier ?? 0) === 2
            };
          },
          { prev: beforeIds, oldActorUuid: prep.tgtAActorUuid, newActorUuid: prep.tgtBActorUuid }
        );
        if (!atkMsg)
          return { status: "fail", reason: "Precondition not observed: fresh-target attack card did not post." };
        createdIds.push(atkMsg.id);

        // Independent GC Resolve (required precondition)
        const gcRes = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsg.id}"] .sc2-primary-action`)
          .first();
        await gcRes.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await gcRes.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: GC Resolve button missing on fresh-target attack card."
          };
        }
        await gcRes.click({ timeout: 5000 });
        await player1Page
          .waitForFunction(
            id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
            atkMsg.id,
            { timeout: 6000 }
          )
          .catch(() => {});

        // 3. Shift-click Roll damage on the resolved attack card (order-independent, never depends on prior sheet damage roll!)
        await player1Page.bringToFront();
        const dmgBtn = player1Page
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsg.id}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        await dmgBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await dmgBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Roll damage button missing on resolved fresh-target attack card."
          };
        }
        await clickTracked(player1Page, dmgBtn, counter, "fresh-shift-damage", { modifiers: ["Shift"] });
        await player1Page
          .waitForFunction(
            prev => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
              );
            },
            beforeIds,
            { timeout: 6000 }
          )
          .catch(() => {});

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        const dmgCheck = await player1Page.evaluate(
          ({ prev, atkUuid, tgtUuid }) => {
            const s = new Set(prev);
            const dmg = [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (!dmg) return { found: false };
            const src = dmg.flags?.spycraft2?.sourceAttack ?? {};
            return {
              found: true,
              id: dmg.id,
              matchesAttack: src.uuid === atkUuid,
              matchesTarget: src.targetUuid === tgtUuid
            };
          },
          { prev: beforeIds, atkUuid: atkMsg.uuid, tgtUuid: prep.tgtBActorUuid }
        );
        if (dmgCheck.id) createdIds.push(dmgCheck.id);

        // Uncounted control (#902): when multiple targets are selected (no single target for range measurement),
        // Shift-click MUST still open the review dialog!
        await closeOpenWindows(player1Page);
        await player1Page.evaluate(
          async ({ fx, tidA, tidB }) => {
            const g = globalThis.game;
            const tA = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tidA);
            const tB = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tidB);
            if (tA) tA.setTarget(true, { user: g.user, releaseOthers: true });
            if (tB) tB.setTarget(true, { user: g.user, releaseOthers: false });
            await g.actors.get(fx.p1SampleId)?.sheet?.render?.({ force: true });
          },
          { fx: fixtures, tidA: prep.tgtAId, tidB: prep.tgtBId }
        );
        await player1Page.waitForTimeout(450);
        const missBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${prep.weaponId}"] [data-action="rollAttack"]`
          )
          .first();
        const missingInfoDiag = await player1Page.evaluate(async fx => {
          const { measureAttack } = await import("/systems/spycraft2/module/apps/map.mjs");
          const a = globalThis.game.actors.get(fx.p1SampleId);
          const m = measureAttack(a, { melee: false });
          return {
            targets: [...(globalThis.game.user?.targets ?? [])].map(t => ({
              id: t.id,
              x: t.document.x,
              y: t.document.y
            })),
            measured: m ? { cover: m.cover, coverStatus: m.coverStatus, distanceFeet: m.distanceFeet } : null
          };
        }, fixtures);
        await missBtn.click({ modifiers: ["Shift"], timeout: 5000 });
        await player1Page
          .locator("dialog[open]:not(.closing)")
          .last()
          .waitFor({ state: "visible", timeout: 2500 })
          .catch(() => {});
        const missingInfoDlgOpened = await player1Page
          .locator("dialog[open]:not(.closing)")
          .last()
          .isVisible()
          .catch(() => false);
        await closeOpenWindows(player1Page);
        // Track any message created during the uncounted control so finally sweeps it cleanly
        const extraMsgs = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.keys()].filter(id => !s.has(id));
        }, beforeIds);
        createdIds.push(...extraMsgs);

        const ok =
          atkMsg.targetsNewTarget &&
          !atkMsg.leaksOldMod &&
          freshDlgInfo === null &&
          dmgCheck.found &&
          dmgCheck.matchesAttack &&
          dmgCheck.matchesTarget &&
          missingInfoDlgOpened &&
          evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: freshDlgInfo
            ? `Fresh-target Shift-click opened review dialog (${freshDlgInfo.title}); ${evalRes.violations.join("; ")}`
            : !atkMsg.targetsNewTarget || atkMsg.leaksOldMod
              ? `Fresh-target card target/modifier check failed (${JSON.stringify(atkMsg)}).`
              : !dmgCheck.found || !dmgCheck.matchesAttack || !dmgCheck.matchesTarget
                ? `Damage card mismatch (${JSON.stringify(dmgCheck)}).`
                : !missingInfoDlgOpened
                  ? "Review dialog did not open when multiple targets were selected (no single target for range measurement)."
                  : evalRes.violations.join("; "),
          evidence: { freshDlgInfo, missingInfoDlgOpened, missingInfoDiag, atkMsg, dmgCheck, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 5. Player: ordinary Incoming Defense response (<= 1 activation; missing button = FAIL)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-incoming-defense",
      title: "Player ordinary Incoming Defense response (Send Defense N) takes <= 1 activation"
    },
    async () => {
      let atkMsgId = null;
      try {
        await closeOpenWindows(player1Page);
        atkMsgId = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const attacker = g.actors.get(fx.npcs.special);
          const weapon = attacker.items.find(i => i.type === "weapon" && /Suppressed SMG/i.test(i.name));
          if (!p1Tok || !weapon) return null;
          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, { target: p1Tok.uuid, targetActorUuid: p1Tok.actor.uuid, quick: true });
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 120));
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
            if (m) return m.id;
          }
          return null;
        }, fixtures);
        if (!atkMsgId) {
          return {
            status: "fail",
            reason: "Precondition not observed: incoming attack card against Player1 did not post."
          };
        }
        const defBtn = player1Page
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /Send Defense/i })
          .first();
        await defBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await defBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Send Defense button missing on Player1's card."
          };
        }

        const counter = createInteractionCounter("Player1-defense");
        await startDomAccounting(player1Page);
        await clickTracked(player1Page, defBtn, counter, "send-defense");
        await player1Page
          .waitForFunction(
            id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.incomingDefense),
            atkMsgId,
            { timeout: 6000 }
          )
          .catch(() => {});
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const sent = await player1Page.evaluate(
          id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.incomingDefense),
          atkMsgId
        );
        const ok = sent && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !sent ? "incomingDefense flag not recorded on attack card." : evalRes.violations.join("; "),
          evidence: { atkMsgId, sent, ...evalRes }
        };
      } finally {
        await readDomAccounting(player1Page).catch(() => {});
        if (atkMsgId)
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), atkMsgId).catch(() => {});
      }
    }
  );

  // 6. Player: ordinary card boost (<= 1 activation)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-card-boost",
      title: "Player ordinary action-die boost on open skill card takes <= 1 activation"
    },
    async () => {
      let msgId = null;
      try {
        await setForcedD20(player1Page, 10);
        await gcPage.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          if (actor && Number(actor.system?.actionDice?.value ?? 0) < 2) {
            await actor.update({ "system.actionDice.value": 3 });
          }
        }, fixtures);
        await player1Page.waitForTimeout(300);
        const setup = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          const beforeDice = Number(actor.system?.actionDice?.value ?? 0);
          const before = new Set([...g.messages.keys()]);
          void actor.rollSkill("acrobatics", null, { quick: true });
          let m = null;
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlgBtn = document.querySelector(
              'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
            );
            if (dlgBtn) dlgBtn.click();
            m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.skillKey === "acrobatics");
            if (m) break;
          }
          return {
            msgId: m?.id ?? null,
            beforeDice,
            origTotal: Number(m?.flags?.spycraft2?.effectiveTotal ?? m?.rolls?.[0]?.total ?? 0)
          };
        }, fixtures);
        msgId = setup.msgId;
        const origDice = setup.beforeDice;
        const origTotal = setup.origTotal;
        if (!msgId)
          return { status: "fail", reason: "Precondition not observed: open Acrobatics skill card did not post." };

        const boostBtn = player1Page
          .locator(`#chat .chat-log .chat-message[data-message-id="${msgId}"] button:not([aria-disabled="true"])`)
          .filter({ hasText: /Boost|Spend 1|action die|\+\d+d\d+/i })
          .first();
        await boostBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await boostBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Boost button missing on skill card." };
        }

        const counter = createInteractionCounter("Player1-boost");
        await startDomAccounting(player1Page);
        await clickTracked(player1Page, boostBtn, counter, "boost-card");
        await player1Page
          .waitForFunction(
            ({ fx, before, mId }) => {
              const diceNow = Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.actionDice?.value ?? before);
              const f = globalThis.game.messages.get(mId)?.flags?.spycraft2;
              return (
                diceNow < before &&
                Boolean(f?.lastBoostPayment?.id) &&
                Array.isArray(f?.lastBoostDice) &&
                f.lastBoostDice.length > 0
              );
            },
            { fx: fixtures, before: origDice, mId: msgId },
            { timeout: 6000 }
          )
          .catch(() => {});
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const boostResult = await player1Page.evaluate(
          ({ fx, mId }) => {
            const f = globalThis.game.messages.get(mId)?.flags?.spycraft2 ?? {};
            return {
              diceAfter: Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.actionDice?.value ?? -1),
              paymentId: f.lastBoostPayment?.id ?? null,
              paymentCount: Number(f.lastBoostPayment?.count ?? 0),
              boostSpent: Number(f.boostSpent ?? 0),
              boostTotal: Number(f.boostTotal ?? 0),
              boostDice: Array.isArray(f.lastBoostDice) ? [...f.lastBoostDice] : [],
              effectiveTotal: Number(f.effectiveTotal ?? 0)
            };
          },
          { fx: fixtures, mId: msgId }
        );
        const cardUpdated =
          Boolean(boostResult.paymentId) &&
          boostResult.paymentCount === 1 &&
          boostResult.boostSpent === 1 &&
          boostResult.boostTotal > 0 &&
          boostResult.boostDice.length >= 1 &&
          boostResult.effectiveTotal > origTotal;
        const ok = boostResult.diceAfter === origDice - 1 && cardUpdated && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            boostResult.diceAfter !== origDice - 1
              ? `Expected action dice ${origDice - 1}, got ${boostResult.diceAfter}.`
              : !cardUpdated
                ? `Boost card update did not complete (paymentId=${boostResult.paymentId}, dice=${JSON.stringify(boostResult.boostDice)}, boostTotal=${boostResult.boostTotal}, total=${origTotal}->${boostResult.effectiveTotal}).`
                : evalRes.violations.join("; "),
          evidence: { msgId, origDice, origTotal, ...boostResult, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        if (msgId) await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
      }
    }
  );

  // 7. Player/Card: critical activation (<= 1), ordinary Apply (<= 1), and Damage save (<= 1)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-critical-apply-and-save",
      title:
        "Critical activation (<= 1), ordinary Apply (<= 1), and Damage save (<= 1) each fit single-activation budgets"
    },
    async () => {
      const createdIds = [];
      try {
        await closeOpenWindows(player1Page);
        await closeOpenWindows(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await unpauseGame(gcPage);
        // Ensure broadcast unpause reaches Player1 even if GC1 thought the game was already unpaused
        const p1StillPaused = await player1Page.evaluate(() => Boolean(globalThis.game?.paused));
        if (p1StillPaused) {
          await gcPage.evaluate(async () => {
            await globalThis.game.togglePause(true, { broadcast: true });
            await new Promise(r => setTimeout(r, 150));
            await globalThis.game.togglePause(false, { broadcast: true });
          });
        }
        await player1Page
          .waitForFunction(() => globalThis.game?.paused === false, null, { timeout: 5000 })
          .catch(() => {});

        // Part A: Critical activation (<= 1) on a forced threat (d20 = 20) hit by Player1
        const prep = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          const actor = g.actors.get(fx.p1SampleId);
          const weapon = actor.items.find(
            i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? "")) && !/stun/i.test(i.name)
          );
          if (!p1Tok || !tgtTok || !weapon) return null;
          await p1Tok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.update({ x: 500, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.actor.update({ "system.defense.misc": -40 });
          if (Number(actor.system?.actionDice?.value ?? 0) < 2) {
            await actor.update({ "system.actionDice.value": 3 });
          }
          return {
            weaponId: weapon.id,
            p1TokUuid: p1Tok.uuid,
            tgtTokId: tgtTok.id,
            tgtActorUuid: tgtTok.actor.uuid,
            origDice: Number(actor.system?.actionDice?.value ?? 0),
            origVit: Number(tgtTok.actor.system?.vitality?.value ?? 0),
            origWnd: Number(tgtTok.actor.system?.wounds?.value ?? 0)
          };
        }, fixtures);
        if (!prep)
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 weapon or Promoted NPC target missing."
          };

        await setForcedD20(player1Page, 20);
        const atkMsgId = await player1Page.evaluate(
          async ({ fx, wId, aTokUuid, tid, tUuid }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const w = actor.items.get(wId);
            const before = new Set([...g.messages.keys()]);
            await actor.rollAttack(w, {
              token: aTokUuid,
              target: g.scenes.get(fx.scenes.tactical).tokens.get(tid)?.uuid,
              targetActorUuid: tUuid,
              quick: true
            });
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
            return m?.id ?? null;
          },
          { fx: fixtures, wId: prep.weaponId, aTokUuid: prep.p1TokUuid, tid: prep.tgtTokId, tUuid: prep.tgtActorUuid }
        );
        await clearForcedD20(player1Page);
        if (!atkMsgId) return { status: "fail", reason: "Precondition not observed: threat attack card did not post." };
        createdIds.push(atkMsgId);

        // GC resolves the hit; if threat confirmation is offered on GC first, confirm it so Activate critical appears on Player1.
        const gcRes = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
          .first();
        await gcRes.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await gcRes.count()) > 0) {
          await gcRes.click({ timeout: 5000 });
          await player1Page
            .waitForFunction(
              id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
              atkMsgId,
              { timeout: 6000 }
            )
            .catch(() => {});
        }
        await player1Page.waitForTimeout(350);
        const gcConfirm = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button:not([aria-disabled="true"])`)
          .filter({ hasText: /Confirm threat|Confirm hit|Confirm\b/i })
          .first();
        if ((await gcConfirm.count()) > 0 && (await gcConfirm.isVisible().catch(() => false))) {
          await gcConfirm.click({ timeout: 4000 }).catch(() => {});
          await player1Page.waitForTimeout(450);
        }

        // Critical activation is a GC action (outcomes.mjs:1056) on the threat hit card.
        const critBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button:not([aria-disabled="true"])`)
          .filter({ hasText: /Activate critical|Confirm critical/i })
          .first();
        await critBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await critBtn.count()) === 0) {
          const gcBtns = await gcPage.evaluate(
            id =>
              [...document.querySelectorAll(`#chat .chat-log .chat-message[data-message-id="${id}"] button`)].map(b =>
                b.textContent?.trim()
              ),
            atkMsgId
          );
          return {
            status: "fail",
            reason: `Precondition not observed: Activate critical button missing on threat hit card (gcButtons=${JSON.stringify(gcBtns)}).`
          };
        }
        const critCounter = createInteractionCounter("GC1-critical");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, critBtn, critCounter, "activate-critical", { modifiers: ["Shift"] });
        await gcPage.waitForTimeout(450);
        const critDlgOk = gcPage
          .locator(
            'dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"]), dialog[open]:not(.closing) footer button[data-action="ok"]'
          )
          .last();
        if ((await critDlgOk.count()) > 0 && (await critDlgOk.isVisible().catch(() => false))) {
          await clickTracked(gcPage, critDlgOk, critCounter, "confirm-critical-dialog");
        }
        await gcPage
          .waitForFunction(
            id =>
              Boolean(
                globalThis.game.messages.get(id)?.flags?.spycraft2?.criticalSuccess ||
                globalThis.game.messages.get(id)?.flags?.spycraft2?.criticalActivated
              ),
            atkMsgId,
            { timeout: 6000 }
          )
          .catch(() => {});
        const critEval = evaluateInteractionBudget(mergeDomIntoCounter(critCounter, await readDomAccounting(gcPage)), {
          maxActivations: 1,
          requireNoMandatoryScroll: true
        });
        const critState = await gcPage.evaluate(
          ({ fx, id }) => ({
            criticalSuccess: Boolean(
              globalThis.game.messages.get(id)?.flags?.spycraft2?.criticalSuccess ||
              globalThis.game.messages.get(id)?.flags?.spycraft2?.criticalActivated
            ),
            diceAfter: Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.actionDice?.value ?? -1)
          }),
          { fx: fixtures, id: atkMsgId }
        );

        // Part B: Ordinary Apply (<= 1) on a real damage card
        const dmgMsgId = await gcPage.evaluate(
          async ({ fx, aId, wId, tUuid }) => {
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const w = actor.items.get(wId);
            const aMsg = g.messages.get(aId);
            const before = new Set([...g.messages.keys()]);
            await actor.rollDamage(w, {
              sourceAttack: { uuid: aMsg.uuid, targetUuid: tUuid, ranged: true },
              quick: true
            });
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "damage");
            return m?.id ?? null;
          },
          { fx: fixtures, aId: atkMsgId, wId: prep.weaponId, tUuid: prep.tgtActorUuid }
        );
        if (!dmgMsgId)
          return { status: "fail", reason: "Precondition not observed: damage card did not post for Apply check." };
        createdIds.push(dmgMsgId);

        const applyBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Apply/i })
          .first();
        await applyBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await applyBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Apply button missing on damage card." };
        }
        const applyCounter = createInteractionCounter("GC1-ordinary-apply");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, applyBtn, applyCounter, "ordinary-apply");
        await gcPage
          .waitForFunction(
            ({ fx, tid, vit0, dId }) => {
              const vit = Number(
                globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ?? vit0
              );
              const applied = globalThis.game.messages.get(dId)?.flags?.spycraft2?.damageAppliedBy;
              return vit < vit0 && Boolean(applied && Object.keys(applied).length > 0);
            },
            { fx: fixtures, tid: prep.tgtTokId, vit0: prep.origVit, dId: dmgMsgId },
            { timeout: 6000 }
          )
          .catch(() => {});
        const applyEval = evaluateInteractionBudget(
          mergeDomIntoCounter(applyCounter, await readDomAccounting(gcPage)),
          { maxActivations: 1, requireNoMandatoryScroll: true }
        );
        const applyState = await gcPage.evaluate(
          ({ fx, tid, dId }) => ({
            vitAfter: Number(
              globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ?? 0
            ),
            wndAfter: Number(
              globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.wounds?.value ?? 0
            ),
            appliedKeys: Object.keys(globalThis.game.messages.get(dId)?.flags?.spycraft2?.damageAppliedBy ?? {})
          }),
          { fx: fixtures, tid: prep.tgtTokId, dId: dmgMsgId }
        );

        // Part C: Damage save (<= 1) on a Standard NPC hit
        const stdDmgSetup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const stdTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const actor = g.actors.get(fx.p1SampleId);
          const w = actor.items.find(
            i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? "")) && !/stun/i.test(i.name)
          );
          if (!stdTok || !w) return null;
          const before = new Set([...g.messages.keys()]);
          await actor.rollDamage(w, { sourceAttack: { targetUuid: stdTok.actor.uuid, ranged: true }, quick: true });
          const m = [...g.messages.values()]
            .reverse()
            .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "damage");
          return m ? { dmgId: m.id, stdActorUuid: stdTok.actor.uuid, stdName: stdTok.name } : null;
        }, fixtures);
        if (!stdDmgSetup)
          return { status: "fail", reason: "Precondition not observed: Standard NPC damage card did not post." };
        const stdDmgId = stdDmgSetup.dmgId;
        createdIds.push(stdDmgId);

        const beforeSaveIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const saveBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${stdDmgId}"] button[data-roll-control]`)
          .filter({ hasText: /Damage save|Roll damage save|Apply to/i })
          .first();
        await saveBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await saveBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Damage save control missing on Standard NPC damage card."
          };
        }
        const saveCounter = createInteractionCounter("GC1-damage-save");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, saveBtn, saveCounter, "damage-save");
        await gcPage
          .waitForFunction(
            ({ prev, actorUuid }) => {
              const s = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m =>
                  !s.has(m.id) &&
                  Boolean(m.flags?.spycraft2?.npcDamageSave) &&
                  m.flags?.spycraft2?.actorUuid === actorUuid
              );
            },
            { prev: beforeSaveIds, actorUuid: stdDmgSetup.stdActorUuid },
            { timeout: 6000 }
          )
          .catch(() => {});
        const saveEval = evaluateInteractionBudget(mergeDomIntoCounter(saveCounter, await readDomAccounting(gcPage)), {
          maxActivations: 1,
          requireNoMandatoryScroll: true
        });
        const savePosted = await gcPage.evaluate(
          ({ prev, actorUuid }) => {
            const s = new Set(prev);
            const saveMsg = [...globalThis.game.messages.values()].find(
              m =>
                !s.has(m.id) &&
                Boolean(m.flags?.spycraft2?.npcDamageSave) &&
                m.flags?.spycraft2?.actorUuid === actorUuid
            );
            return {
              saveMsgId: saveMsg?.id ?? null,
              npcDamageSave: saveMsg?.flags?.spycraft2?.npcDamageSave ?? null
            };
          },
          { prev: beforeSaveIds, actorUuid: stdDmgSetup.stdActorUuid }
        );
        if (savePosted.saveMsgId) createdIds.push(savePosted.saveMsgId);

        const critOk = critState.criticalSuccess && critState.diceAfter === prep.origDice - 1 && critEval.pass;
        const applyOk =
          (applyState.vitAfter < prep.origVit || applyState.wndAfter < prep.origWnd) &&
          applyState.appliedKeys.length > 0 &&
          applyEval.pass;
        const saveOk = Boolean(savePosted.saveMsgId) && Boolean(savePosted.npcDamageSave) && saveEval.pass;
        const ok = critOk && applyOk && saveOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Card-step budgets failed (critOk=${critOk} [${critEval.measured.activations}/1], applyOk=${applyOk} [${applyEval.measured.activations}/1], saveOk=${saveOk} [${saveEval.measured.activations}/1]).`,
          evidence: { critState, critEval, applyState, applyEval, savePosted, saveEval }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 8. Conflict-free Undo from chat card (<= 1 activation, verifying BOTH restored state AND undo.done === true)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-conflict-free-undo",
      title: "Conflict-free Undo from chat card restores exact state and marks undo.done in <= 1 activation"
    },
    async () => {
      let undoMsgId = null;
      try {
        const setup = await gcPage.evaluate(async fx => {
          const { withUndo } = await import("/systems/spycraft2/module/apps/undo.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          const origVit = Number(actor.system.vitality.value);
          const before = new Set([...g.messages.keys()]);
          await withUndo([actor], "Gate 4 Undo check", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, origVit - 2) });
          });
          const m = [...g.messages.values()].reverse().find(x => !before.has(x.id) && x.flags?.spycraft2?.undo);
          return { undoMsgId: m?.id ?? null, origVit };
        }, fixtures);
        undoMsgId = setup.undoMsgId;
        if (!undoMsgId) return { status: "fail", reason: "Precondition not observed: Undo note did not post." };

        const undoBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${undoMsgId}"] button`)
          .filter({ hasText: /Undo/i })
          .first();
        await undoBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await undoBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition not observed: Undo button missing on Undo note." };
        }

        const counter = createInteractionCounter("GC1-undo");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, undoBtn, counter, "click-undo");
        await gcPage
          .waitForFunction(id => globalThis.game.messages.get(id)?.flags?.spycraft2?.undo?.done === true, undoMsgId, {
            timeout: 6000
          })
          .catch(() => {});
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const after = await gcPage.evaluate(
          ({ fx, id }) => ({
            vitAfter: Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.vitality?.value ?? -1),
            undoDone: globalThis.game.messages.get(id)?.flags?.spycraft2?.undo?.done === true
          }),
          { fx: fixtures, id: undoMsgId }
        );
        const ok = after.vitAfter === setup.origVit && after.undoDone && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !after.undoDone
            ? "Undo record flags.spycraft2.undo.done was not marked true."
            : after.vitAfter !== setup.origVit
              ? `Vitality not restored (${after.vitAfter} !== ${setup.origVit}).`
              : evalRes.violations.join("; "),
          evidence: { undoMsgId, origVit: setup.origVit, after, ...evalRes }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        if (undoMsgId)
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), undoMsgId).catch(() => {});
      }
    }
  );

  // 9. Player: ordinary movement (10 ft) and free 5-ft step via REAL mouse drag on canvas as Player1 (<= 1 drag each)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-ordinary-movement-and-5ft-step",
      title: "Player ordinary movement and free 5-ft step each commit via 1 real canvas drag with movement record"
    },
    async () => {
      let origTurn = null;
      try {
        await closeOpenWindows(player1Page);
        await closeOpenWindows(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        await unpauseGame(gcPage);
        // Ensure broadcast unpause reaches Player1 even if GC1 thought the game was already unpaused
        const p1StillPaused = await player1Page.evaluate(() => Boolean(globalThis.game?.paused));
        if (p1StillPaused) {
          await gcPage.evaluate(async () => {
            await globalThis.game.togglePause(true, { broadcast: true });
            await new Promise(r => setTimeout(r, 150));
            await globalThis.game.togglePause(false, { broadcast: true });
          });
        }
        await player1Page
          .waitForFunction(() => globalThis.game?.paused === false, null, { timeout: 5000 })
          .catch(() => {});

        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const p1Idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          if (!p1Tok || p1Idx < 0) return null;
          // Place Player1 token on clear open ground at (300, 1100) inside sceneRect and make it Player1's active turn
          const origTurn = combat.turn;
          await p1Tok.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
          await combat.update({ turn: p1Idx });
          const c = combat.turns[p1Idx];
          await c.unsetFlag("spycraft2", "movement").catch(() => {});
          await c.unsetFlag("spycraft2", "actions").catch(() => {});
          return { tokId: p1Tok.id, combatantId: c.id, p1Idx, gridSize: scene.grid.size ?? 100, origTurn };
        }, fixtures);
        if (!setup) return { status: "fail", reason: "Precondition not observed: Player1 token or combatant missing." };
        origTurn = setup.origTurn;
        await player1Page
          .waitForFunction(
            ({ cid, idx, tid }) => {
              const c = globalThis.game.combats.get(cid);
              const t = globalThis.canvas?.scene?.tokens?.get(tid);
              return c?.turn === idx && t?.x === 300 && t?.y === 1100;
            },
            { cid: fixtures.combatId, idx: setup.p1Idx, tid: setup.tokId },
            { timeout: 6000 }
          )
          .catch(() => {});
        await player1Page.bringToFront();
        await player1Page.mouse.click(400, 120);
        await player1Page.evaluate(tid => {
          globalThis.canvas?.tokens?.activate?.();
          globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid)?.control?.({ releaseOthers: true });
        }, setup.tokId);
        await player1Page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await player1Page.waitForTimeout(450);

        // Part A: Free 5-ft step (1 square = gridSize px) via REAL mouse drag as Player1!
        // Offset by +35px to clear PIXI v8's ~18px drag-initiation threshold so the token snaps cleanly to the next square.
        const stepCounter = createInteractionCounter("Player1-5ft-step");
        await startDomAccounting(player1Page);
        const stepDrag = await dragTokenOnCanvas(
          player1Page,
          setup.tokId,
          300 + setup.gridSize * 1.5 + 35,
          1100 + setup.gridSize * 0.5,
          stepCounter,
          "real-5ft-step-drag"
        );
        const stepEval = evaluateInteractionBudget(
          mergeDomIntoCounter(stepCounter, await readDomAccounting(player1Page)),
          { maxActivations: 1, maxDrags: 1, requireNoMandatoryScroll: true }
        );
        await gcPage
          .waitForFunction(
            ({ cid, cId }) =>
              Boolean(globalThis.game.combats.get(cid)?.combatants.get(cId)?.getFlag?.("spycraft2", "movement")),
            { cid: fixtures.combatId, cId: setup.combatantId },
            { timeout: 5000 }
          )
          .catch(() => {});
        const stepMoveRec = await gcPage.evaluate(
          ({ cid, cId }) =>
            structuredClone(
              globalThis.game.combats.get(cid)?.combatants.get(cId)?.getFlag?.("spycraft2", "movement") ?? null
            ),
          { cid: fixtures.combatId, cId: setup.combatantId }
        );

        // Reset combatant movement flag & token to (300, 1100) before measuring ordinary 10-ft move
        await gcPage.evaluate(
          async ({ fx, tid, cId }) => {
            const g = globalThis.game;
            const tok = g.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
            const c = g.combats.get(fx.combatId)?.combatants.get(cId);
            await tok?.update({ x: 300, y: 1100, elevation: 0 }, { animate: false, teleport: true });
            await c?.unsetFlag("spycraft2", "movement").catch(() => {});
            await c?.unsetFlag("spycraft2", "actions").catch(() => {});
          },
          { fx: fixtures, tid: setup.tokId, cId: setup.combatantId }
        );
        await player1Page
          .waitForFunction(
            tid => {
              const t = globalThis.canvas?.scene?.tokens?.get(tid);
              return t?.x === 300 && t?.y === 1100;
            },
            setup.tokId,
            { timeout: 5000 }
          )
          .catch(() => {});
        await player1Page.mouse.click(400, 120);
        await player1Page.evaluate(tid => {
          globalThis.canvas?.tokens?.activate?.();
          globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid)?.control?.({ releaseOthers: true });
        }, setup.tokId);
        await player1Page.waitForTimeout(350);

        // Part B: Ordinary 10-ft move (2 squares = 2*gridSize px) via REAL mouse drag as Player1!
        const beforeMoveFlag = await gcPage.evaluate(
          ({ cid, cId }) =>
            JSON.stringify(
              globalThis.game.combats.get(cid)?.combatants.get(cId)?.getFlag?.("spycraft2", "movement") ?? null
            ),
          { cid: fixtures.combatId, cId: setup.combatantId }
        );
        const moveCounter = createInteractionCounter("Player1-ordinary-move");
        await startDomAccounting(player1Page);
        const moveDrag = await dragTokenOnCanvas(
          player1Page,
          setup.tokId,
          300 + setup.gridSize * 2.5,
          1100 + setup.gridSize * 0.5,
          moveCounter,
          "real-10ft-move-drag"
        );
        const moveEval = evaluateInteractionBudget(
          mergeDomIntoCounter(moveCounter, await readDomAccounting(player1Page)),
          { maxActivations: 1, maxDrags: 1, requireNoMandatoryScroll: true }
        );
        await gcPage
          .waitForFunction(
            ({ cid, cId, before }) => {
              const cur =
                globalThis.game.combats.get(cid)?.combatants.get(cId)?.getFlag?.("spycraft2", "movement") ?? null;
              return cur !== null && JSON.stringify(cur) !== before;
            },
            { cid: fixtures.combatId, cId: setup.combatantId, before: beforeMoveFlag },
            { timeout: 5000 }
          )
          .catch(() => {});
        const moveRec = await gcPage.evaluate(
          ({ cid, cId }) =>
            structuredClone(
              globalThis.game.combats.get(cid)?.combatants.get(cId)?.getFlag?.("spycraft2", "movement") ?? null
            ),
          { cid: fixtures.combatId, cId: setup.combatantId }
        );

        const stepOk = stepDrag.ok && stepMoveRec?.feet === 5 && stepMoveRec?.bonusStepUsed === true && stepEval.pass;
        const moveOk = moveDrag.ok && moveRec?.feet === 10 && moveRec?.bonusStepUsed === false && moveEval.pass;
        const ok = stepOk && moveOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Real canvas drag movement failed (stepOk=${stepOk} [drag=${stepDrag.ok}, feet=${stepMoveRec?.feet}, free=${stepMoveRec?.bonusStepUsed}], moveOk=${moveOk} [drag=${moveDrag.ok}, feet=${moveRec?.feet}, free=${moveRec?.bonusStepUsed}]).`,
          evidence: { stepDrag, stepMoveRec, stepEval, moveDrag, moveRec, moveEval }
        };
      } finally {
        await readDomAccounting(player1Page).catch(() => {});
        if (origTurn !== null) {
          await gcPage
            .evaluate(
              async ({ cid, turn }) => {
                await globalThis.game.combats.get(cid)?.update?.({ turn });
              },
              { cid: fixtures.combatId, turn: origTurn }
            )
            .catch(() => {});
        }
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
      }
    }
  );

  // 10. Conditions: common condition (<= 2), timed preset (<= 3), and Shaken step / direct favorite (<= 1)
  await runGate4Check(
    report,
    only,
    {
      id: "g4-player-conditions-common-timed-shaken",
      title: "Common condition (<= 2), timed preset (<= 3), and direct Shaken step / favorite (<= 1) fit budgets"
    },
    async () => {
      let origTurn = null;
      try {
        await closeOpenWindows(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });

        const setup = await gcPage.evaluate(async fx => {
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const prevTurn = combat?.turn ?? null;
          const p1Idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
          if (p1Idx >= 0) await combat.update({ turn: p1Idx });
          const actor = combat.combatant?.actor ?? g.actors.get(fx.p1SampleId);
          await openGCConsole({ window: true });
          return { actorUuid: actor.uuid, beforeEffectIds: [...actor.effects].map(e => e.id), prevTurn };
        }, fixtures);
        origTurn = setup.prevTurn;
        await gcPage.waitForTimeout(450);

        // Part A: Common condition from GC Console Conditions palette (<= 2 activations)
        const condBtn = gcPage
          .locator(
            '.gc-console button[data-action="actingConditions"]:visible, .gc-console button[data-action="openConditions"]:visible'
          )
          .first();
        if ((await condBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: actingConditions button missing in GC Console."
          };
        }
        const commonCounter = createInteractionCounter("GC1-common-condition");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, condBtn, commonCounter, "open-conditions");
        await gcPage.waitForTimeout(400);
        const pickBtn = gcPage
          .locator(
            '[popover]:popover-open button[data-condition-id]:not([aria-pressed="true"]):visible, .sc2-conditions button[data-condition-id]:not([aria-pressed="true"]):visible'
          )
          .first();
        if ((await pickBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: condition button missing in condition palette."
          };
        }
        await clickTracked(gcPage, pickBtn, commonCounter, "pick-common-condition");
        await gcPage.waitForTimeout(450);
        const commonEval = evaluateInteractionBudget(
          mergeDomIntoCounter(commonCounter, await readDomAccounting(gcPage)),
          { maxActivations: 2, requireNoMandatoryScroll: true }
        );
        const commonAdded = await gcPage.evaluate(
          async ({ uuid, before }) => {
            const a = await globalThis.fromUuid(uuid);
            const prev = new Set(before);
            return [...(a?.effects ?? [])].filter(e => !prev.has(e.id)).map(e => e.name);
          },
          { uuid: setup.actorUuid, before: setup.beforeEffectIds }
        );

        // Part B: Timed condition preset (<= 3 activations) — open palette, pick timed duration preset, apply condition
        await closeOpenWindows(gcPage);
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const beforeTimedIds = await gcPage.evaluate(async uuid => {
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          const a = await globalThis.fromUuid(uuid);
          return [...(a?.effects ?? [])].map(e => e.id);
        }, setup.actorUuid);
        await gcPage.waitForTimeout(350);

        const timedCounter = createInteractionCounter("GC1-timed-condition");
        await startDomAccounting(gcPage);
        const condBtn2 = gcPage
          .locator(
            '.gc-console button[data-action="actingConditions"]:visible, .gc-console button[data-action="openConditions"]:visible'
          )
          .first();
        await clickTracked(gcPage, condBtn2, timedCounter, "open-conditions-timed");
        await gcPage.waitForTimeout(400);
        const presetTrigger = gcPage.locator('button[data-preset-for]:not([aria-disabled="true"]):visible').first();
        let timedPresetClicked = false;
        if ((await presetTrigger.count()) > 0) {
          await clickTracked(gcPage, presetTrigger, timedCounter, "open-timed-presets");
          await gcPage.waitForTimeout(250);
          const presetDurBtn = gcPage.locator(".sc2-presets button[data-preset-duration]:visible").first();
          if ((await presetDurBtn.count()) > 0) {
            await clickTracked(gcPage, presetDurBtn, timedCounter, "pick-timed-preset");
            timedPresetClicked = true;
            await gcPage.waitForTimeout(450);
          }
        }
        const timedEval = evaluateInteractionBudget(
          mergeDomIntoCounter(timedCounter, await readDomAccounting(gcPage)),
          { maxActivations: 3, requireNoMandatoryScroll: true }
        );
        const timedEffects = await gcPage.evaluate(
          async ({ uuid, before }) => {
            const a = await globalThis.fromUuid(uuid);
            const prev = new Set(before);
            return [...(a?.effects ?? [])]
              .filter(e => !prev.has(e.id))
              .map(e => ({
                id: e.id,
                name: e.name,
                rounds: e.duration?.rounds ?? null,
                turns: e.duration?.turns ?? null,
                seconds: e.duration?.seconds ?? null,
                hasPositiveTimedDuration:
                  Number(e.duration?.rounds ?? 0) > 0 ||
                  Number(e.duration?.turns ?? 0) > 0 ||
                  Number(e.duration?.seconds ?? 0) > 0
              }));
          },
          { uuid: setup.actorUuid, before: beforeTimedIds }
        );

        // Part C: Direct Shaken step (<= 1 activation) via Token HUD inline Shaken + button
        await closeOpenWindows(gcPage);
        await closeOpenWindows(player1Page);
        const shakenBefore = await gcPage.evaluate(async fx => {
          const { shakenStateFromActor } = await import("/systems/spycraft2/module/rules/shaken.mjs");
          const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.document.actorId === fx.p1SampleId);
          if (!tok) return { ok: false, gradeBefore: 0 };
          globalThis.canvas?.tokens?.activate?.();
          tok.control?.({ releaseOthers: true });
          await globalThis.canvas?.hud?.token?.bind?.(tok);
          return { ok: true, gradeBefore: shakenStateFromActor(tok.actor).grade };
        }, fixtures);
        await gcPage.waitForTimeout(400);

        const shakenBtn = gcPage.locator('button[aria-label="Increase Shaken"]:visible').first();
        const shakenCounter = createInteractionCounter("GC1-shaken-step");
        await startDomAccounting(gcPage);
        let shakenClicked = false;
        if ((await shakenBtn.count()) > 0) {
          await clickTracked(gcPage, shakenBtn, shakenCounter, "shaken-step-plus");
          shakenClicked = true;
          await gcPage.waitForTimeout(450);
        }
        const shakenEval = evaluateInteractionBudget(
          mergeDomIntoCounter(shakenCounter, await readDomAccounting(gcPage)),
          { maxActivations: 1, requireNoMandatoryScroll: true }
        );
        const shakenAfterGrade = await gcPage.evaluate(async fx => {
          const { shakenStateFromActor } = await import("/systems/spycraft2/module/rules/shaken.mjs");
          return shakenStateFromActor(globalThis.game.actors.get(fx.p1SampleId)).grade;
        }, fixtures);

        const commonOk = commonAdded.length > 0 && commonEval.pass;
        const timedOk = timedPresetClicked && timedEffects.some(e => e.hasPositiveTimedDuration) && timedEval.pass;
        const shakenOk =
          shakenBefore.ok && shakenClicked && shakenAfterGrade === shakenBefore.gradeBefore + 1 && shakenEval.pass;
        const ok = commonOk && timedOk && shakenOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Conditions budget failed (commonOk=${commonOk} [${commonEval.measured.activations}/2], timedOk=${timedOk} [preset=${timedPresetClicked}, ${timedEval.measured.activations}/3], shakenOk=${shakenOk} [clicked=${shakenClicked}, grade=${shakenBefore.gradeBefore}->${shakenAfterGrade}, ${shakenEval.measured.activations}/1]).`,
          evidence: {
            commonAdded,
            commonEval,
            timedPresetClicked,
            timedEffects,
            timedEval,
            shakenBefore,
            shakenAfterGrade,
            shakenClicked,
            shakenEval
          }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await gcPage
          .evaluate(() => {
            globalThis.canvas?.hud?.token?.clear?.();
            globalThis.canvas?.tokens?.releaseAll?.();
          })
          .catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origTurn !== null) {
          await gcPage
            .evaluate(
              async ({ cid, turn }) => {
                await globalThis.game.combats.get(cid)?.update?.({ turn });
              },
              { cid: fixtures.combatId, turn: origTurn }
            )
            .catch(() => {});
        }
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
      }
    }
  );
}
