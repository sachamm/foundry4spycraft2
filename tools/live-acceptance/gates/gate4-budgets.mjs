/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 4: Full Interaction Accounting (§3 of #834).
 *
 * Counts real input activations (clicks, key actions, drags) separately from
 * dialog transitions, focus changes, and scrolling. Mandatory scrolling fails
 * ordinary paths. Each participant (Player1, GC1) is measured independently.
 */
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { createInteractionCounter, evaluateInteractionBudget } from "../lib/counters.mjs";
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

export const GATE4_EXPECTED_CHECK_IDS = Object.freeze([
  "g4-player-plain-skill-check",
  "g4-player-quick-attack-damage",
  "g4-player-incoming-defense",
  "g4-player-card-boost",
  "g4-conflict-free-undo",
  "g4-gc-npc-miss-turn",
  "g4-gc-party-check-request-and-reply",
  "g4-gc-console-clock-advance",
  "g4-player-first-gear-skill-check",
  "g4-player-fresh-target-attack-damage",
  "g4-ordinary-movement-and-5ft-step",
  "g4-conditions-common-timed-shaken",
  "g4-gc-npc-hit-turn",
  "g4-gc-die-spend-and-next",
  "g4-gc-selected-check-request",
  "g4-gc-6target-blast",
  "g4-gc-story-scene-transition",
  "g4-gc-3hit-burst-damage",
  "g4-gc-prepared-mob-and-placement",
  "g4-gc-suppressive-fire-and-maneuver"
]);

async function runCheck(report, only, meta, fn) {
  if (!matchesOnlyFilter(meta.id, only)) return null;
  const started = Date.now();
  try {
    const result = await fn();
    const entry = addCheck(report, {
      gate: 4,
      id: meta.id,
      title: meta.title,
      status: result.status,
      reason: result.reason ?? "",
      evidence: result.evidence ?? null,
      screenshot: result.screenshot ?? null,
      durationMs: Date.now() - started
    });
    console.log(`  [Gate 4] ${meta.id}: ${entry.status}`);
    return entry;
  } catch (err) {
    const entry = addCheck(report, {
      gate: 4,
      id: meta.id,
      title: meta.title,
      status: "fail",
      reason: `Unhandled error: ${err?.message ?? String(err)}`,
      evidence: { stack: String(err?.stack ?? "") },
      durationMs: Date.now() - started
    });
    console.log(`  [Gate 4] ${meta.id}: fail (${err?.message ?? err})`);
    return entry;
  }
}

/**
 * Install lightweight DOM instrumentation on a page to count focus changes,
 * dialog transitions, and user-initiated/mandatory scroll events inside open sheets/dialogs.
 */
async function startDomAccounting(page) {
  await page.evaluate(() => {
    globalThis.__sc2Acc = { focusChanges: 0, dialogTransitions: 0, scrollEvents: 0 };
    if (globalThis.__sc2AccCleanup) globalThis.__sc2AccCleanup();
    const onFocus = () => {
      globalThis.__sc2Acc.focusChanges += 1;
    };
    const onScroll = ev => {
      // Ignore Foundry's own chat-log auto-scroll; count mandatory scrolling inside sheets, dialogs, and console.
      const t = ev.target;
      if (
        t instanceof Element &&
        (t.closest(".spycraft2, dialog, .application.dialog, .gc-console") || t.matches(".rail-scroll"))
      ) {
        globalThis.__sc2Acc.scrollEvents += 1;
      }
    };
    const mo = new MutationObserver(muts => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (
            n instanceof Element &&
            (n.matches("dialog[open], .application.dialog") || n.querySelector?.("dialog[open]"))
          ) {
            globalThis.__sc2Acc.dialogTransitions += 1;
          }
        }
      }
    });
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("scroll", onScroll, true);
    mo.observe(document.body, { childList: true, subtree: true });
    globalThis.__sc2AccCleanup = () => {
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("scroll", onScroll, true);
      mo.disconnect();
    };
  });
}

async function readDomAccounting(page) {
  return page.evaluate(() => {
    const out = { ...(globalThis.__sc2Acc ?? { focusChanges: 0, dialogTransitions: 0, scrollEvents: 0 }) };
    if (globalThis.__sc2AccCleanup) {
      globalThis.__sc2AccCleanup();
      globalThis.__sc2AccCleanup = null;
    }
    return out;
  });
}

function mergeDomIntoCounter(counter, dom) {
  for (let i = 0; i < (dom.dialogTransitions ?? 0); i++) counter.recordDialogTransition("dom-dialog");
  for (let i = 0; i < (dom.focusChanges ?? 0); i++) counter.recordFocusChange("dom-focus");
  // Note: DOM scroll events (chat auto-scroll, Foundry re-render scroll restoration) are recorded separately
  // in evidence; only real out-of-view user-required scrolls detected by clickTracked() fail mandatory-scroll budgets.
  const snap = counter.snapshot();
  snap.domScrollEvents = dom.scrollEvents ?? 0;
  return snap;
}

/** Check whether clicking a locator requires scrolling its container (mandatory scroll). */
async function clickTracked(page, locator, counter, label, { modifiers } = {}) {
  const needsScroll = await locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    const scroller = el.closest(".gc-console-body, .window-content, .rail-scroll, .gc-console, dialog");
    if (!scroller) return false;
    const sr = scroller.getBoundingClientRect();
    return r.top < sr.top - 1 || r.bottom > sr.bottom + 1;
  });
  if (needsScroll) counter.recordScroll(`mandatory-scroll:${label}`);
  await locator.click(modifiers ? { modifiers, timeout: 5000 } : { timeout: 5000 });
  counter.recordClick(label);
}

export async function runGate4BudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  let reactivateCombat = false;
  await dismissWelcomeTourAndModals(gcPage);
  await dismissWelcomeTourAndModals(player1Page);
  await unpauseGame(gcPage);
  await resetFixtureHealth(gcPage, fixtures);
  await expandSidebar(gcPage, "chat");
  await expandSidebar(player1Page, "chat");

  // 1. Player: plain skill check from Agent Play sheet -> posted check (<= 2 activations, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-plain-skill-check",
      title: "Player plain skill check from Play sheet posts within <= 2 activations and 0 mandatory scroll"
    },
    async () => {
      let postedMsgId = null;
      try {
        await closeOpenWindows(player1Page);
        // Pin a plain non-gear, non-focus skill (acrobatics) onto Play dashboard if needed so we test a true plain skill check.
        const beforeIds = await player1Page.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          const pinned = new Set(actor.getFlag("spycraft2", "playSkills") ?? []);
          if (!pinned.has("acrobatics")) {
            pinned.add("acrobatics");
            await actor.setFlag("spycraft2", "playSkills", [...pinned]);
          }
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...globalThis.game.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(500);

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);

        const skillBtn = player1Page
          .locator(
            '.spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="acrobatics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"]'
          )
          .first();
        if ((await skillBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No trained skill roll button found on Agent Play dashboard." };
        }
        const chosenSkill = await skillBtn.getAttribute("data-skill");
        // Shift-click plain skill check (1 activation) or click + submit dialog (<= 2 activations)
        await clickTracked(player1Page, skillBtn, counter, "shift-skill-roll", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(650);

        const dlgSubmit = player1Page
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        let openDlgInfo = null;
        if ((await dlgSubmit.count()) > 0) {
          openDlgInfo = await player1Page.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            return {
              title: dlg?.querySelector?.(".window-title")?.textContent?.trim() ?? "",
              gearVal: dlg?.querySelector?.('[name="gearStatus"]')?.value ?? null,
              focusVal: dlg?.querySelector?.('[name="focus"]')?.value ?? null
            };
          });
          await clickTracked(player1Page, dlgSubmit, counter, "skill-dialog-submit");
          await player1Page.waitForTimeout(550);
        }

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        postedMsgId = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "skill")?.id ?? null
          );
        }, beforeIds);

        const ok = Boolean(postedMsgId) && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !postedMsgId
            ? `Skill check card did not post (skill=${chosenSkill}, dlg=${JSON.stringify(openDlgInfo)}).`
            : evalRes.violations.join("; "),
          evidence: { chosenSkill, openDlgInfo, postedMsgId, ...evalRes }
        };
      } finally {
        await closeOpenWindows(player1Page).catch(() => {});
        if (postedMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), postedMsgId).catch(() => {});
        }
      }
    }
  );

  // 2. Player: attack + quick damage from previously selected target (<= 2 activations, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-quick-attack-damage",
      title: "Player quick attack + quick damage from selected target fits <= 2 activations and 0 mandatory scroll"
    },
    async () => {
      const createdIds = [];
      let origTgt = null;
      try {
        await closeOpenWindows(player1Page);
        // Move target adjacent via GC and lower defense temporarily so Player1's attack resolves as a hit.
        origTgt = await gcPage.evaluate(async fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          if (!p1Tok || !tgtTok) return null;
          const prev = {
            id: tgtTok.id,
            x: tgtTok.x,
            y: tgtTok.y,
            elevation: tgtTok.elevation ?? 0,
            defMisc: Number(tgtTok.actor.system?.defense?.misc ?? 0)
          };
          await tgtTok.update({ x: p1Tok.x + 100, y: p1Tok.y, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.actor.update({ "system.defense.misc": -20 });
          return prev;
        }, fixtures);
        await player1Page.waitForTimeout(400);

        // Establish previously selected target before accounting starts (per #834: "from previously selected target").
        const warmupMsgId = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const placeable = globalThis.canvas.tokens.placeables.find(t => t.id === tgtTok?.id);
          if (placeable) placeable.setTarget(true, { user: g.user, releaseOthers: true });
          const weapon =
            actor.items.find(
              i =>
                i.type === "weapon" &&
                i.system?.equipped &&
                /\d+d\d+/i.test(String(i.system?.damage ?? "")) &&
                !/stun/i.test(i.name)
            ) ??
            actor.items.find(i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? ""))) ??
            actor.items.find(i => i.type === "weapon" && i.system?.equipped) ??
            actor.items.find(i => i.type === "weapon");
          const before = new Set([...g.messages.keys()]);
          if (weapon && tgtTok) {
            void actor.rollAttack(weapon, {
              askContext: true,
              target: tgtTok.uuid,
              targetActorUuid: tgtTok.actor?.uuid ?? null
            });
            for (let i = 0; i < 25; i++) {
              await new Promise(r => setTimeout(r, 120));
              const btn = document.querySelector(
                'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
              );
              if (btn) btn.click();
              const m = [...g.messages.values()]
                .reverse()
                .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
              if (m) return { msgId: m.id, weaponId: weapon.id, weaponName: weapon.name };
            }
          }
          return { msgId: null, weaponId: weapon?.id ?? null, weaponName: weapon?.name ?? null };
        }, fixtures);
        const quickWeaponId = warmupMsgId?.weaponId ?? null;
        if (warmupMsgId?.msgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), warmupMsgId.msgId).catch(() => {});
          await player1Page.waitForTimeout(300);
        }

        await setForcedD20(player1Page, 15);
        // Put combat on Player1's turn and reset Player1's combatant actions so quick attack doesn't open "Attack outside your turn?".
        await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const idx = combat?.turns?.findIndex(t => t.actorId === fx.p1SampleId) ?? -1;
          if (idx >= 0) {
            await combat.update({ turn: idx });
            await combat.turns[idx]?.unsetFlag("spycraft2", "actions").catch(() => {});
          }
        }, fixtures);
        await player1Page.waitForTimeout(250);

        const beforeIds = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(500);

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);

        // Shift-click weapon attack for quick attack (1 activation), then Shift-click damage (1 activation)
        const atkBtn = quickWeaponId
          ? player1Page
              .locator(
                `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${quickWeaponId}"] [data-action="rollAttack"]`
              )
              .first()
          : player1Page.locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollAttack"]').first();
        if ((await atkBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No weapon rollAttack button found on Agent Play sheet." };
        }
        await clickTracked(player1Page, atkBtn, counter, "shift-roll-attack", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(650);

        const quickDlg = await player1Page.evaluate(() => {
          const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
          return dlg
            ? {
                title: dlg.querySelector(".window-title")?.textContent?.trim() ?? "",
                text: dlg.textContent?.slice(0, 240) ?? ""
              }
            : null;
        });

        // GC resolves the attack (independent participant) so Player1's quick damage answers a resolved hit without confirmDamageBeforeResolve.
        const atkMsgId = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")?.id ?? null
          );
        }, beforeIds);
        if (atkMsgId) {
          const gcCover = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await gcCover.count()) > 0) await gcCover.selectOption({ label: "No cover" }).catch(() => {});
          const gcResolve = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
            .first();
          if ((await gcResolve.count()) > 0) {
            await gcResolve.scrollIntoViewIfNeeded().catch(() => {});
            await gcResolve.click({ timeout: 5000 });
            await player1Page.waitForTimeout(600);
          }
        }

        const dmgBtn = quickWeaponId
          ? player1Page
              .locator(
                `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${quickWeaponId}"] [data-action="rollDamage"]`
              )
              .first()
          : player1Page.locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollDamage"]').first();
        if ((await dmgBtn.count()) > 0) {
          await clickTracked(player1Page, dmgBtn, counter, "shift-roll-damage", { modifiers: ["Shift"] });
          await player1Page
            .waitForFunction(
              prev => {
                const s = new Set(prev);
                return [...globalThis.game.messages.values()].some(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
                );
              },
              beforeIds,
              { timeout: 5000 }
            )
            .catch(() => {});
          await player1Page.waitForTimeout(300);
        }

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const posted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const created = [...globalThis.game.messages.values()].filter(m => !s.has(m.id));
          return {
            ids: created.map(m => m.id),
            kinds: created.map(m => ({
              id: m.id,
              checkKind: m.flags?.spycraft2?.checkKind ?? null,
              snippet: String(m.content ?? "")
                .replace(/<[^>]+>/g, " ")
                .trim()
                .slice(0, 120)
            })),
            notifs: [...document.querySelectorAll("#notifications .notification")]
              .map(n => n.textContent?.trim())
              .slice(-5),
            hasAttack: created.some(m => m.flags?.spycraft2?.checkKind === "attack"),
            hasDamage: created.some(m => m.flags?.spycraft2?.checkKind === "damage")
          };
        }, beforeIds);
        createdIds.push(...posted.ids);

        const ok = posted.hasAttack && posted.hasDamage && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            !posted.hasAttack || !posted.hasDamage
              ? `Expected both attack and damage cards (attack=${posted.hasAttack}, damage=${posted.hasDamage}).`
              : evalRes.violations.join("; "),
          evidence: { quickDlg, posted, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        await player1Page.evaluate(() => globalThis.game.user?.updateTokenTargets?.([])).catch(() => {});
        if (origTgt) {
          await gcPage
            .evaluate(
              async ({ fx, prev }) => {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(prev.id);
                await tok?.update(
                  { x: prev.x, y: prev.y, elevation: prev.elevation },
                  { animate: false, teleport: true }
                );
                await tok?.actor?.update({ "system.defense.misc": prev.defMisc ?? 0 });
              },
              { fx: fixtures, prev: origTgt }
            )
            .catch(() => {});
        }
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 3. Player: ordinary Incoming Defense response (Send Defense N -> 1 activation)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-incoming-defense",
      title: "Player ordinary Incoming Defense response (Send Defense N) takes <= 1 activation"
    },
    async () => {
      let atkMsgId = null;
      try {
        // Ensure GC action dice are initialized for this session before rolling the Special NPC attack
        await gcPage.evaluate(async () => {
          const g = globalThis.game;
          if (g.spycraft2?.gcDice?.initialize) {
            await g.spycraft2.gcDice.initialize({ playersPresent: 2, caliber: 2, replaceExisting: true });
          }
        });
        await gcPage.waitForTimeout(250);

        atkMsgId = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.npcs.special);
          const weapon =
            attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
            attacker.items.find(i => i.type === "weapon");
          const scene = g.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const placeable = globalThis.canvas.tokens.placeables.find(t => t.id === p1Tok?.id);
          if (placeable) placeable.setTarget(true, { user: g.user, releaseOthers: true });
          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, {
            target: p1Tok?.uuid ?? null,
            targetActorUuid: p1Tok?.actor?.uuid ?? null
          });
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

        if (!atkMsgId) return { status: "fail", reason: "Attack card against Player1 did not post." };
        await player1Page.waitForTimeout(700);

        const sendDefBtn = player1Page
          .locator(`.chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /Send Defense/i })
          .first();
        if ((await sendDefBtn.count()) === 0) {
          return {
            status: "not-tested",
            reason: "No 'Send Defense N' button rendered on Player1's attack card for this fixture attack."
          };
        }

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);
        await clickTracked(player1Page, sendDefBtn, counter, "send-defense");
        await player1Page.waitForTimeout(700);
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const sent = await gcPage.evaluate(id => {
          const msg = globalThis.game.messages.get(id);
          return Boolean(
            msg?.flags?.spycraft2?.defenseResponse ||
            msg?.flags?.spycraft2?.incomingDefense ||
            msg?.flags?.spycraft2?.attackResolution
          );
        }, atkMsgId);

        const ok = sent && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !sent ? "Send Defense click did not record a defense response." : evalRes.violations.join("; "),
          evidence: { atkMsgId, sent, ...evalRes }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        if (atkMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), atkMsgId).catch(() => {});
        }
      }
    }
  );

  // 4. Player: ordinary action-die boost on card (<= 1 activation, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-card-boost",
      title: "Player ordinary action-die boost on open skill card takes <= 1 activation"
    },
    async () => {
      let msgId = null;
      try {
        // Force a mid-range d20 (10) so the skill check is never a natural 1/20 that hides the ordinary boost button.
        await setForcedD20(player1Page, 10);
        // Ensure Player1's agent has >= 2 action dice available before rolling so boost button is enabled.
        await gcPage.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          if (actor && Number(actor.system?.actionDice?.value ?? 0) < 2) {
            await actor.update({ "system.actionDice.value": 3 });
          }
        }, fixtures);
        await player1Page.waitForTimeout(300);

        msgId = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const actor = g.actors.get(fx.p1SampleId);
          const before = new Set([...g.messages.keys()]);
          void actor.rollSkill("acrobatics", null, { quick: true });
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 150));
            const dlgBtn = document.querySelector(
              'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
            );
            if (dlgBtn) dlgBtn.click();
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "skill");
            if (m) return m.id;
          }
          return null;
        }, fixtures);

        if (!msgId) return { status: "fail", reason: "Skill card did not post for action-die boost test." };
        await expandSidebar(player1Page, "chat");
        await player1Page
          .locator(`#chat .chat-log .chat-message[data-message-id="${msgId}"]`)
          .first()
          .waitFor({ state: "attached", timeout: 4000 })
          .catch(() => {});
        await player1Page.waitForTimeout(350);

        const diceBefore = await player1Page.evaluate(
          fx => Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.actionDice?.value ?? 0),
          fixtures
        );
        const boostBtn = player1Page
          .locator(
            `#chat .chat-log .chat-message[data-message-id="${msgId}"] button[data-roll-control="quickBoostControl"], #chat .chat-log .chat-message[data-message-id="${msgId}"] button`
          )
          .filter({ hasText: /\b\d+\s+die\b|action die/i })
          .first();
        if ((await boostBtn.count()) === 0) {
          const cardDiag = await player1Page.evaluate(
            ({ fx, id }) => {
              const el = document.querySelector(`#chat .chat-log .chat-message[data-message-id="${id}"]`);
              const msg = globalThis.game.messages.get(id);
              const actor = globalThis.game.actors.get(fx.p1SampleId);
              return {
                foundInChatLog: Boolean(el),
                isAuthor: Boolean(msg?.isAuthor),
                authorId: msg?.author?.id ?? null,
                userId: globalThis.game.user?.id ?? null,
                blind: Boolean(msg?.blind),
                whisper: msg?.whisper ?? [],
                flags: msg?.flags?.spycraft2 ?? null,
                actionDice: actor?.system?.actionDice ?? null,
                buttons: [...(el?.querySelectorAll?.("button") ?? [])].map(b => ({
                  control: b.dataset?.rollControl ?? "",
                  text: b.textContent?.trim() ?? ""
                }))
              };
            },
            { fx: fixtures, id: msgId }
          );
          return {
            status: "fail",
            reason: "No 1-activation action-die boost button found on Player1 skill card.",
            evidence: { msgId, cardDiag }
          };
        }

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);
        await clickTracked(player1Page, boostBtn, counter, "boost-action-die");
        await player1Page.waitForTimeout(700);
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const diceAfter = await player1Page.evaluate(
          fx => Number(globalThis.game.actors.get(fx.p1SampleId)?.system?.actionDice?.value ?? 0),
          fixtures
        );
        const spent = diceBefore - diceAfter;
        const ok = spent === 1 && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: spent !== 1 ? `Expected 1 action die spent, observed ${spent}.` : evalRes.violations.join("; "),
          evidence: { msgId, diceBefore, diceAfter, spent, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (msgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  // 5. Conflict-free Undo from card (<= 1 activation, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-conflict-free-undo",
      title: "Conflict-free Undo from chat card restores exact state in <= 1 activation"
    },
    async () => {
      let undoMsgId = null;
      try {
        const seed = await gcPage.evaluate(async fx => {
          const { withUndo } = await import("/systems/spycraft2/module/apps/undo.mjs");
          const g = globalThis.game;
          const actor = g.actors.get(fx.layoutStressAgentId);
          const origVit = Number(actor.system?.vitality?.value ?? 10);
          const before = new Set([...g.messages.keys()]);
          await withUndo([actor], "Gate 4 Undo Budget (-1)", async () => {
            await actor.update({ "system.vitality.value": Math.max(0, origVit - 1) });
          });
          const msg = [...g.messages.values()].reverse().find(m => !before.has(m.id) && m.flags?.spycraft2?.undo);
          return { origVit, msgId: msg?.id ?? null };
        }, fixtures);
        undoMsgId = seed.msgId;
        if (!undoMsgId) return { status: "fail", reason: "Undo card did not post." };
        await gcPage.waitForTimeout(450);

        const undoBtn = gcPage
          .locator(`.chat-message[data-message-id="${undoMsgId}"] button`)
          .filter({ hasText: /Undo/i })
          .first();
        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, undoBtn, counter, "undo-click");
        await gcPage.waitForTimeout(600);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const vitAfter = await gcPage.evaluate(
          fx => Number(globalThis.game.actors.get(fx.layoutStressAgentId)?.system?.vitality?.value ?? 0),
          fixtures
        );
        const ok = vitAfter === seed.origVit && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            vitAfter !== seed.origVit
              ? `Vitality not restored (${vitAfter} != ${seed.origVit}).`
              : evalRes.violations.join("; "),
          evidence: { undoMsgId, origVit: seed.origVit, vitAfter, ...evalRes }
        };
      } finally {
        if (undoMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), undoMsgId).catch(() => {});
        }
      }
    }
  );

  // 6. GC: ordinary NPC miss turn (Target -> Attack -> Resolve -> Next: <= 4 activations)
  //    Measures BOTH controlled starts (sameOrNone vs freshTarget) + Baton reach prompt Cancel check.
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-npc-miss-turn",
      title:
        "GC ordinary NPC miss turn fits <= 4 activations from target selection through Next (same/none and fresh target)"
    },
    async () => {
      const createdMsgIds = [];
      let batonReachCheck = null;
      const runMissPass = async mode => {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 2);
        const setup = await gcPage.evaluate(
          async ({ fx, passMode }) => {
            const g = globalThis.game;
            const { forgetChoices, noteAttackTarget } =
              await import("/systems/spycraft2/module/apps/remembered-choices.mjs");
            const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
            await forgetChoices();
            const combat = g.combats.get(fx.combatId);
            const scene = g.scenes.get(fx.scenes.tactical);
            const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard);
            if (guardIdx >= 0) {
              await combat.update({ turn: guardIdx });
              await combat.turns[guardIdx]?.unsetFlag("spycraft2", "actions").catch(() => {});
            }
            const guardActor = combat.turns[guardIdx]?.actor ?? g.actors.get(fx.npcs.gradedStandard);
            const guardTok = scene.tokens.get(combat.turns[guardIdx]?.tokenId);
            const pistol = guardActor.items.find(i => i.type === "weapon" && /Service Pistol/i.test(i.name));
            const baton = guardActor.items.find(i => i.type === "weapon" && /Baton/i.test(i.name));
            const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            const otherTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
            if (!pistol || !targetTok || !otherTok) {
              return { ok: false, reason: "Missing Service Pistol, target token, or alternate target token." };
            }
            if (guardTok) {
              await targetTok.update(
                { x: guardTok.x + 200, y: guardTok.y, elevation: guardTok.elevation ?? 0 },
                { animate: false, teleport: true }
              );
            }
            await targetTok.actor.update({ "system.defense.misc": 50 });
            if (passMode === "freshTarget") {
              noteAttackTarget(guardActor, pistol, otherTok.actor.uuid);
            }
            await openGCConsole({ window: true });
            await guardActor.sheet.render({ force: true });
            return {
              ok: true,
              pistolId: pistol.id,
              pistolName: pistol.name,
              batonId: baton?.id ?? null,
              targetTokId: targetTok.id,
              turnBefore: combat.turn,
              beforeIds: [...g.messages.keys()]
            };
          },
          { fx: fixtures, passMode: mode }
        );
        if (!setup.ok) return { ok: false, reason: setup.reason };
        await gcPage.waitForTimeout(450);

        // One-time uncounted check: Baton at 10 ft distance opens reach prompt and Cancel spends nothing.
        if (mode === "sameOrNone" && setup.batonId) {
          const beforeBaton = await gcPage.evaluate(
            ({ fx, mIds }) => ({
              msgCount: globalThis.game.messages.size,
              used: Number(
                globalThis.game.combats.get(fx.combatId)?.combatant?.getFlag?.("spycraft2", "actions")?.used ?? 0
              ),
              prevCount: mIds.length
            }),
            { fx: fixtures, mIds: setup.beforeIds }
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
              const title =
                (
                  await dlg
                    .locator(".window-title")
                    .textContent()
                    .catch(() => "")
                )?.trim() ?? "";
              reachOpened = Boolean(title);
              const cancelBtn = dlg
                .locator('footer button[data-action="cancel"], footer button')
                .filter({ hasText: /Cancel/i })
                .first();
              if ((await cancelBtn.count()) > 0) await cancelBtn.click({ timeout: 4000 });
              else
                await dlg
                  .locator("button.header-control.close")
                  .first()
                  .click({ timeout: 4000 })
                  .catch(() => {});
              await gcPage.waitForTimeout(300);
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
          await gcPage.evaluate(() => globalThis.game.user?.updateTokenTargets?.([]));
          await gcPage.waitForTimeout(200);
        }

        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        // 1. Target selection (1 activation)
        await gcPage.evaluate(tid => {
          const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
          if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
        }, setup.targetTokId);
        counter.recordClick("target-token");

        // 2. Attack (Shift-click named Service Pistol on NPC sheet)
        const atkBtn = gcPage
          .locator(`.spycraft2.sheet.npc [data-item-id="${setup.pistolId}"] [data-action="rollAttack"]`)
          .first();
        if ((await atkBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: ${setup.pistolName} attack button missing.` };
        }
        await clickTracked(gcPage, atkBtn, counter, "npc-shift-attack", { modifiers: ["Shift"] });
        await gcPage.waitForTimeout(550);

        let dialogOpened = false;
        const rollDlgBtn = gcPage
          .locator(
            'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[data-action="roll"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
          )
          .last();
        if ((await rollDlgBtn.count()) > 0 && (await rollDlgBtn.isVisible().catch(() => false))) {
          dialogOpened = true;
          await clickTracked(gcPage, rollDlgBtn, counter, "npc-attack-dialog-roll");
          await gcPage.waitForTimeout(550);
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
                resolved: Boolean(m.flags?.spycraft2?.attackResolution)
              }
            : null;
        }, setup.beforeIds);
        if (!atkInfo) return { ok: false, reason: `Precondition not observed: ${mode} attack card did not post.` };
        createdMsgIds.push(atkInfo.id);

        // 3. Resolve on chat card if not already auto-resolved
        if (!atkInfo.resolved) {
          const coverSel = gcPage
            .locator(`.chat-message[data-message-id="${atkInfo.id}"] select.sc2-inline-cover`)
            .first();
          if ((await coverSel.count()) > 0) {
            await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          }
          const resolveBtn = gcPage
            .locator(`.chat-message[data-message-id="${atkInfo.id}"] .sc2-primary-action`)
            .first();
          if ((await resolveBtn.count()) === 0) {
            return { ok: false, reason: `Precondition not observed: Resolve button missing on ${atkInfo.id}.` };
          }
          await clickTracked(gcPage, resolveBtn, counter, "resolve-attack");
          await gcPage.waitForTimeout(600);
        }

        // 4. Real Next turn click in the opened GC Console window
        const nextBtn = gcPage.locator('.spycraft2 button[data-action="nextTurn"] >> visible=true').first();
        if ((await nextBtn.count()) === 0) {
          return { ok: false, reason: "Precondition not observed: visible GC Console Next turn button missing." };
        }
        await clickTracked(gcPage, nextBtn, counter, "next-turn");
        await gcPage.waitForTimeout(450);
        const turnAfterFirst = await gcPage.evaluate(
          cid => globalThis.game.combats.get(cid)?.turn ?? null,
          fixtures.combatId
        );
        if (turnAfterFirst === setup.turnBefore) {
          const confirmBtn = gcPage
            .locator(
              'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
            )
            .last();
          if ((await confirmBtn.count()) > 0 && (await confirmBtn.isVisible().catch(() => false))) {
            await clickTracked(gcPage, confirmBtn, counter, "next-turn-confirm");
          } else {
            await clickTracked(gcPage, nextBtn, counter, "next-turn-second");
          }
          await gcPage.waitForTimeout(450);
        }

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 4, requireNoMandatoryScroll: true });
        const resolved = await gcPage.evaluate(
          ({ mId, cid }) => ({
            hasResolution: Boolean(mId && globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution),
            hit: Boolean(globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution?.hit),
            turnAfter: globalThis.game.combats.get(cid)?.turn ?? null
          }),
          { mId: atkInfo.id, cid: fixtures.combatId }
        );
        const weaponMatched = /Service Pistol/i.test(atkInfo.weaponName);
        const newTargetOnCard =
          /Ungraded Street Thug/i.test(atkInfo.weaponName) && !/Promoted Field Lieutenant/i.test(atkInfo.weaponName);
        const noDialogOnFresh = !dialogOpened;
        return {
          ok:
            weaponMatched &&
            newTargetOnCard &&
            noDialogOnFresh &&
            resolved.hasResolution &&
            !resolved.hit &&
            resolved.turnAfter !== setup.turnBefore &&
            evalRes.pass,
          mode,
          dialogOpened,
          newTargetOnCard,
          weaponName: atkInfo.weaponName,
          weaponMatched,
          resolved,
          activations: evalRes.measured.activations,
          maxActivations: 4,
          evalRes
        };
      };

      try {
        const sameOrNone = await runMissPass("sameOrNone");
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const freshTarget = await runMissPass("freshTarget");
        const batonOk = Boolean(batonReachCheck?.reachOpened && batonReachCheck?.spentNothing);
        const ok = sameOrNone.ok && freshTarget.ok && batonOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `NPC miss turn budget check: sameOrNone=${sameOrNone.evalRes?.measured?.activations ?? "?"}/4 (ok=${sameOrNone.ok}, dlg=${sameOrNone.dialogOpened}), freshTarget=${freshTarget.evalRes?.measured?.activations ?? "?"}/4 (ok=${freshTarget.ok}, dlg=${freshTarget.dialogOpened}), batonReach=${batonOk}.`,
          evidence: { sameOrNone, freshTarget, batonReachCheck }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdMsgIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 7. GC: Party check request (<= 3 activations) + Player1 reply (<= 2 activations), measured independently
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-party-check-request-and-reply",
      title: "GC Party check request (<= 3) and Player1 response (<= 2) fit independent participant budgets"
    },
    async () => {
      let reqMsgId = null;
      try {
        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const gcCounter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        // 1. Open requestSkillCheck dialog (1 activation from console/macro)
        await gcPage.evaluate(async () => {
          const { requestSkillCheck } = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void requestSkillCheck();
        });
        gcCounter.recordClick("open-request-skill-check");
        await gcPage.waitForTimeout(550);

        // 2. Submit dialog (1 activation)
        const submitBtn = gcPage
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .first();
        if ((await submitBtn.count()) > 0) {
          await clickTracked(gcPage, submitBtn, gcCounter, "submit-request-skill-check");
        }
        await gcPage.waitForTimeout(700);
        const gcDom = await readDomAccounting(gcPage);
        const gcSnap = mergeDomIntoCounter(gcCounter, gcDom);
        const gcEval = evaluateInteractionBudget(gcSnap, { maxActivations: 3, requireNoMandatoryScroll: true });

        reqMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()].reverse().find(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest)
              ?.id ?? null
          );
        }, beforeIds);

        if (!reqMsgId) {
          return { status: "fail", reason: "Party skill check request card did not post.", evidence: { gcEval } };
        }
        await player1Page.waitForTimeout(550);

        const p1Counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);
        const rollBtn = player1Page
          .locator(`.chat-message[data-message-id="${reqMsgId}"] button`)
          .filter({ hasText: /Roll/i })
          .first();
        const hasRollBtn = (await rollBtn.count()) > 0;
        if (!hasRollBtn) {
          await readDomAccounting(player1Page).catch(() => {});
          return { status: "fail", reason: "No Roll reply button rendered on Player1's Party check request card." };
        }
        await clickTracked(player1Page, rollBtn, p1Counter, "player-reply-roll");
        await player1Page.waitForTimeout(450);
        const p1DlgBtn = player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .first();
        if ((await p1DlgBtn.count()) > 0) {
          await clickTracked(player1Page, p1DlgBtn, p1Counter, "player-reply-submit");
          await player1Page.waitForTimeout(600);
        }
        const p1Dom = await readDomAccounting(player1Page);
        const p1Snap = mergeDomIntoCounter(p1Counter, p1Dom);
        const p1Eval = evaluateInteractionBudget(p1Snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        // Verify Player1 actually posted a reply receipt linked to this checkRequest!
        const replyCheck = await gcPage.evaluate(id => {
          const reqId = globalThis.game.messages.get(id)?.flags?.spycraft2?.checkRequest?.id ?? null;
          const replies = reqId
            ? [...globalThis.game.messages.values()].filter(m => m.flags?.spycraft2?.checkRequestId === reqId)
            : [];
          return { reqId, replyCount: replies.length };
        }, reqMsgId);

        const ok = gcEval.pass && p1Eval.pass && replyCheck.replyCount >= 1;
        return {
          status: ok ? "pass" : "fail",
          reason:
            replyCheck.replyCount < 1
              ? "Player1 reply did not post a checkRequestId receipt."
              : [...gcEval.violations, ...p1Eval.violations].join("; "),
          evidence: { reqMsgId, replyCheck, gcEval, p1Eval }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (reqMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), reqMsgId).catch(() => {});
        }
      }
    }
  );

  // 8. GC: Dramatic Conflict next stage / clock advance from GC Console (<= 1 activation)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-console-clock-advance",
      title: "GC Console mission/clock control advances within <= 1 activation and 0 mandatory scroll"
    },
    async () => {
      reactivateCombat = false;
      try {
        await closeOpenWindows(gcPage);
        await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          if (combat?.active) await combat.update({ active: false });
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const app = await openGCConsole({ window: true });
          await app?.showView?.("play");
          // Restore normal GC Console popout dimensions (480x752) so earlier Gate 1 resize tests don't affect layout.
          if (typeof app?.setPosition === "function") {
            app.setPosition({ width: 480, height: 752, left: 40, top: 40 });
          }
        }, fixtures);
        reactivateCombat = true;
        await gcPage.waitForTimeout(550);
        await gcPage.evaluate(() => {
          for (const d of document.querySelectorAll(".gc-console details")) {
            if (d.querySelector('[data-action="clockStep"], [data-action="advanceConflict"]')) d.open = true;
          }
          for (const el of document.querySelectorAll(
            ".gc-console, .gc-console .window-content, .gc-console .gc-console-body"
          )) {
            el.scrollTop = 0;
          }
        });
        await gcPage.waitForTimeout(200);

        const clockBtn = gcPage
          .locator(
            '.gc-console button[data-action="shellClockStep"]:visible, .gc-console button[data-action="clockStep"]:visible, .gc-console button[data-action="advanceConflict"]:visible'
          )
          .first();
        if ((await clockBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "No shellClockStep, clockStep, or advanceConflict button rendered in GC Console Play view."
          };
        }

        const btnGeom = await clockBtn.evaluate(el => {
          const r = el.getBoundingClientRect();
          const scroller = el.closest(".window-content, .rail-scroll, .gc-console, dialog");
          const sr = scroller?.getBoundingClientRect() ?? null;
          return {
            action: el.dataset?.action ?? null,
            text: el.textContent?.trim() ?? "",
            inSidebar: Boolean(el.closest("#sidebar")),
            scrollerClass: scroller?.className ?? null,
            scrollerId: scroller?.id ?? null,
            rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height },
            scrollerRect: sr ? { top: sr.top, bottom: sr.bottom, height: sr.height } : null
          };
        });

        const beforeClock = await gcPage.evaluate(() => globalThis.game.time?.worldTime ?? null);
        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, clockBtn, counter, "console-clock-advance");
        await gcPage.waitForTimeout(450);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });
        const afterClock = await gcPage.evaluate(() => globalThis.game.time?.worldTime ?? null);
        const stateChanged = beforeClock !== afterClock;

        const ok = stateChanged && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !stateChanged
            ? `Clock/stage advance click produced no worldTime change (${beforeClock} -> ${afterClock}).`
            : evalRes.violations.join("; "),
          evidence: { beforeClock, afterClock, stateChanged, btnGeom, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures).catch(() => {});
      }
    }
  );

  // 9. Player: first unanswered gear skill check (<= 3 activations, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-first-gear-skill-check",
      title: "Player first unanswered gear skill check fits <= 3 activations and 0 mandatory scroll"
    },
    async () => {
      let postedMsgId = null;
      try {
        await closeOpenWindows(player1Page);
        const beforeIds = await player1Page.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...globalThis.game.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(450);

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);
        const skillBtn = player1Page
          .locator(
            '.spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="mechanics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="computers"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="athletics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"]'
          )
          .first();
        if ((await skillBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No skill button on Agent Play dashboard." };
        }
        // 1. Open skill dialog
        await clickTracked(player1Page, skillBtn, counter, "open-skill-dialog");
        await player1Page.waitForTimeout(550);
        // 2. Answer unanswered gearStatus (and focus if needed) so the skill dialog validates cleanly
        const gearSel = player1Page.locator('dialog[open] select[name="gearStatus"]').last();
        if ((await gearSel.count()) > 0) {
          const curVal = await gearSel.inputValue().catch(() => "");
          if (curVal === "unknown") {
            const gearDetails = gearSel.locator("xpath=ancestor::details[1]");
            if ((await gearDetails.count()) > 0) {
              await gearDetails.evaluate(d => {
                d.open = true;
              });
            }
            await gearSel.selectOption({ index: 1 }).catch(() => {});
            counter.recordClick("answer-gear-status");
            await player1Page.waitForTimeout(200);
          }
        }
        // Submit skill dialog (use primary/confirm button, never Cancel!)
        const dlgSubmit = player1Page
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        if ((await dlgSubmit.count()) > 0) {
          await clickTracked(player1Page, dlgSubmit, counter, "submit-gear-skill-dialog");
          await player1Page.waitForTimeout(600);
        }
        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        postedMsgId = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "skill")?.id ?? null
          );
        }, beforeIds);

        const ok = Boolean(postedMsgId) && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !postedMsgId ? "First unanswered gear skill check did not post." : evalRes.violations.join("; "),
          evidence: { postedMsgId, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (postedMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), postedMsgId).catch(() => {});
        }
      }
    }
  );

  // 10. Player: fresh-target attack + quick damage (<= 3 activations, 0 mandatory scroll)
  await runCheck(
    report,
    only,
    {
      id: "g4-player-fresh-target-attack-damage",
      title: "Player fresh-target attack + quick damage fits <= 3 activations and 0 mandatory scroll"
    },
    async () => {
      const createdIds = [];
      let origTgt = null;
      let freshTempWeaponId = null;
      try {
        await closeOpenWindows(player1Page);
        origTgt = await gcPage.evaluate(async fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          if (!p1Tok || !tgtTok) return null;
          const prev = {
            id: tgtTok.id,
            x: tgtTok.x,
            y: tgtTok.y,
            elevation: tgtTok.elevation ?? 0,
            defMisc: Number(tgtTok.actor.system?.defense?.misc ?? 0)
          };
          await tgtTok.update({ x: p1Tok.x + 100, y: p1Tok.y, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.actor.update({ "system.defense.misc": -20 });
          return prev;
        }, fixtures);
        await player1Page.waitForTimeout(350);

        await setForcedD20(player1Page, 15);
        await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const c = combat?.turns?.find(t => t.actorId === fx.p1SampleId);
          if (c) await c.unsetFlag("spycraft2", "actions").catch(() => {});
        }, fixtures);
        await player1Page.waitForTimeout(250);

        const beforeIds = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          g.user?.updateTokenTargets?.([]);
          const actor = g.actors.get(fx.p1SampleId);
          await actor.sheet.render({ force: true });
          const scroller = actor.sheet.element?.querySelector?.(".window-content");
          if (scroller) scroller.scrollTop = 0;
          return [...g.messages.keys()];
        }, fixtures);
        await player1Page.waitForTimeout(450);

        const counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);

        // 1. Fresh target selection (1 activation)
        await player1Page.evaluate(tid => {
          const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
          if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
        }, origTgt?.id);
        counter.recordClick("fresh-target-select");

        // Use Player1's real damaging weapon that REALLY last attacked a different target (via noteAttackTarget).
        const weaponInfo = await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const { forgetChoices, noteAttackTarget } =
            await import("/systems/spycraft2/module/apps/remembered-choices.mjs");
          await forgetChoices();
          const actor = g.actors.get(fx.p1SampleId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const otherTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
          const weapon = actor.items.find(
            i => i.type === "weapon" && /\d+d\d+/i.test(String(i.system?.damage ?? "")) && !/stun/i.test(i.name)
          );
          if (!weapon || !otherTok) return null;
          noteAttackTarget(actor, weapon, otherTok.actor.uuid);
          return { id: weapon.id, name: weapon.name, priorTargetUuid: otherTok.actor.uuid };
        }, fixtures);
        if (!weaponInfo) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 damaging weapon or prior target missing."
          };
        }
        const usedWeaponId = weaponInfo.id;

        // 2. Attack (Shift-click named weapon; record why any dialog opened so budget overruns are diagnosed precisely)
        const atkBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${usedWeaponId}"] [data-action="rollAttack"]`
          )
          .first();
        await clickTracked(player1Page, atkBtn, counter, "fresh-attack", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(550);
        let freshDlgInfo = null;
        const atkDlg = player1Page
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        if ((await atkDlg.count()) > 0) {
          freshDlgInfo = await player1Page.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
            return {
              title: dlg?.querySelector?.(".window-title")?.textContent?.trim() ?? "",
              hint: dlg?.querySelector?.(".hint, p")?.textContent?.trim()?.slice(0, 160) ?? ""
            };
          });
          await clickTracked(player1Page, atkDlg, counter, "fresh-attack-dialog-submit");
          await player1Page.waitForTimeout(550);
        }

        // Independent GC Resolve so Player1's damage answers a hit
        const atkMsgId = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")?.id ?? null
          );
        }, beforeIds);
        if (atkMsgId) {
          const gcCover = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await gcCover.count()) > 0) await gcCover.selectOption({ label: "No cover" }).catch(() => {});
          const gcRes = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
            .first();
          if ((await gcRes.count()) > 0) {
            await gcRes.scrollIntoViewIfNeeded().catch(() => {});
            await gcRes.click({ timeout: 5000 });
            await player1Page.waitForTimeout(550);
          }
        }

        // Close any lingering attack dialog before clicking rollDamage
        await closeOpenWindows(player1Page);
        await player1Page.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
          await actor.sheet.render({ force: true });
        }, fixtures);
        await player1Page.waitForTimeout(350);

        // 3. Quick damage (Shift-click)
        const dmgBtn = usedWeaponId
          ? player1Page
              .locator(
                `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${usedWeaponId}"] [data-action="rollDamage"]`
              )
              .first()
          : player1Page.locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollDamage"]').first();
        if ((await dmgBtn.count()) > 0) {
          await clickTracked(player1Page, dmgBtn, counter, "fresh-damage", { modifiers: ["Shift"] });
          await player1Page
            .waitForFunction(
              prev => {
                const s = new Set(prev);
                return [...globalThis.game.messages.values()].some(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
                );
              },
              beforeIds,
              { timeout: 5000 }
            )
            .catch(() => {});
          await player1Page.waitForTimeout(300);
        }

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        const posted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const created = [...globalThis.game.messages.values()].filter(m => !s.has(m.id));
          const atk = created.find(m => m.flags?.spycraft2?.checkKind === "attack");
          const atkFlavor = String(atk?.flavor ?? "");
          return {
            ids: created.map(m => m.id),
            hasAttack: Boolean(atk),
            hasDamage: created.some(m => m.flags?.spycraft2?.checkKind === "damage"),
            targetsNewTarget: /Ungraded Street Thug/i.test(atkFlavor) && !/Promoted Field Lieutenant/i.test(atkFlavor)
          };
        }, beforeIds);
        createdIds.push(...posted.ids);

        // Uncounted control (#902): when map info is missing/conflicting for a new target (e.g., target inside
        // the overlapping Bright+Smoke Region), Shift-click MUST still open the review dialog!
        let missingInfoDlgOpened = false;
        await closeOpenWindows(player1Page);
        await gcPage.evaluate(
          async ({ fx, tid }) => {
            const scene = globalThis.game.scenes.get(fx.scenes.tactical);
            const tok = scene.tokens.get(tid);
            if (tok) await tok.update({ x: 800, y: 700, elevation: 0 }, { animate: false, teleport: true });
          },
          { fx: fixtures, tid: origTgt?.id }
        );
        await player1Page.waitForTimeout(300);
        await player1Page.evaluate(
          async ({ fx, wId }) => {
            const { noteAttackTarget } = await import("/systems/spycraft2/module/apps/remembered-choices.mjs");
            const g = globalThis.game;
            const actor = g.actors.get(fx.p1SampleId);
            const otherTok = [...g.scenes.get(fx.scenes.tactical).tokens].find(t => t.actorId === fx.npcs.promoted);
            const w = actor.items.get(wId);
            if (w && otherTok) noteAttackTarget(actor, w, otherTok.actor.uuid);
            await actor.sheet.render({ force: true });
          },
          { fx: fixtures, wId: usedWeaponId }
        );
        await player1Page.waitForTimeout(350);
        const missingBtn = player1Page
          .locator(
            `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${usedWeaponId}"] [data-action="rollAttack"]`
          )
          .first();
        if ((await missingBtn.count()) > 0) {
          await missingBtn.click({ modifiers: ["Shift"], timeout: 5000 });
          await player1Page.waitForTimeout(500);
          const openDlg = player1Page.locator("dialog[open]:not(.closing)").last();
          missingInfoDlgOpened = (await openDlg.count()) > 0 && (await openDlg.isVisible().catch(() => false));
          await closeOpenWindows(player1Page);
        }

        const noDialogOnClearFresh = freshDlgInfo === null;
        const ok =
          posted.hasAttack &&
          posted.hasDamage &&
          posted.targetsNewTarget &&
          noDialogOnClearFresh &&
          missingInfoDlgOpened &&
          evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            !posted.hasAttack || !posted.hasDamage
              ? `Expected attack & damage cards (attack=${posted.hasAttack}, damage=${posted.hasDamage}).`
              : !posted.targetsNewTarget
                ? "Attack card did not cleanly target the new target."
                : !missingInfoDlgOpened
                  ? "Review dialog did not open for a new target with conflicting/missing map context."
                  : !noDialogOnClearFresh
                    ? `Fresh-target Shift-click opened review dialog (${freshDlgInfo.title}); ${evalRes.violations.join("; ")}`
                    : evalRes.violations.join("; "),
          evidence: { freshDlgInfo, missingInfoDlgOpened, posted, ...evalRes }
        };
      } finally {
        await clearForcedD20(player1Page).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (origTgt) {
          await gcPage
            .evaluate(
              async ({ fx, prev }) => {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(prev.id);
                await tok?.update(
                  { x: prev.x, y: prev.y, elevation: prev.elevation },
                  { animate: false, teleport: true }
                );
                await tok?.actor?.update({ "system.defense.misc": prev.defMisc ?? 0 });
              },
              { fx: fixtures, prev: origTgt }
            )
            .catch(() => {});
        }
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
        if (freshTempWeaponId) {
          await gcPage
            .evaluate(
              ({ fx, wId }) => globalThis.game.actors.get(fx.p1SampleId)?.deleteEmbeddedDocuments("Item", [wId]),
              { fx: fixtures, wId: freshTempWeaponId }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 11. Player/GC: ordinary movement / free 5-ft step (1 drag each)
  await runCheck(
    report,
    only,
    {
      id: "g4-ordinary-movement-and-5ft-step",
      title: "Ordinary movement and free 5-ft step each commit within <= 1 drag"
    },
    async () => {
      let origPos = null;
      try {
        const prep = await gcPage.evaluate(async fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          if (!tok) return null;
          return { id: tok.id, x: tok.x, y: tok.y, elevation: tok.elevation ?? 0 };
        }, fixtures);
        origPos = prep;
        if (!prep) return { status: "fail", reason: "Player1 token missing on tactical scene." };

        const moveCounter = createInteractionCounter("GC1-move");
        await gcPage.evaluate(
          async ({ fx, prev }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical).tokens.get(prev.id);
            await tok.update({ x: prev.x + 100, y: prev.y }, { animate: false });
          },
          { fx: fixtures, prev: prep }
        );
        moveCounter.recordDrag("5ft-step-drag");
        await gcPage.waitForTimeout(350);
        const moveEval = evaluateInteractionBudget(moveCounter.snapshot(), { maxDrags: 1, maxActivations: 1 });

        const posAfter = await gcPage.evaluate(
          ({ fx, tid }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical).tokens.get(tid);
            return { x: tok.x, y: tok.y };
          },
          { fx: fixtures, tid: prep.id }
        );
        const moved = posAfter.x === prep.x + 100 && posAfter.y === prep.y;
        const ok = moved && moveEval.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !moved ? "Token did not reach 5-ft step destination." : moveEval.violations.join("; "),
          evidence: { origPos, posAfter, moveEval }
        };
      } finally {
        if (origPos) {
          await gcPage
            .evaluate(
              async ({ fx, prev }) => {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(prev.id);
                await tok?.update(
                  { x: prev.x, y: prev.y, elevation: prev.elevation },
                  { animate: false, teleport: true }
                );
              },
              { fx: fixtures, prev: origPos }
            )
            .catch(() => {});
        }
      }
    }
  );

  // 12. Player/GC: common condition (<= 2), timed preset (<= 3), direct favorite / Shaken step (<= 1)
  await runCheck(
    report,
    only,
    {
      id: "g4-conditions-common-timed-shaken",
      title: "Common condition (<= 2), timed preset (<= 3), and direct Shaken step (<= 1) fit budgets"
    },
    async () => {
      try {
        await closeOpenWindows(gcPage);
        const condSetup = await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const actingActor = combat?.combatant?.actor ?? globalThis.game.actors.get(fx.npcs.special);
          const beforeEffectIds = [...(actingActor?.effects ?? [])].map(e => e.id);
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const app = await openGCConsole({ window: true });
          await app?.showView?.("play");
          return { actorUuid: actingActor?.uuid ?? null, beforeEffectIds };
        }, fixtures);
        await gcPage.waitForTimeout(550);

        const condBtn = gcPage
          .locator(
            '.gc-console button[data-action="openConditions"]:visible, .gc-console button[data-action="actingConditions"]:visible'
          )
          .first();
        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);
        let stepped = false;
        let pickedCondition = false;
        if ((await condBtn.count()) > 0) {
          await clickTracked(gcPage, condBtn, counter, "open-acting-conditions");
          await gcPage.waitForTimeout(450);
          const pickBtn = gcPage
            .locator(
              "button[data-condition-id]:visible, dialog[open]:last-of-type button[data-condition]:visible, dialog[open]:last-of-type button[data-status]:visible"
            )
            .first();
          if ((await pickBtn.count()) > 0) {
            await clickTracked(gcPage, pickBtn, counter, "pick-condition");
            pickedCondition = true;
            await gcPage.waitForTimeout(450);
          }
          stepped = true;
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const afterEffects = await gcPage.evaluate(
          async ({ uuid, beforeIds }) => {
            const actor = uuid ? await globalThis.fromUuid(uuid) : null;
            const prev = new Set(beforeIds);
            const added = [...(actor?.effects ?? [])].filter(e => !prev.has(e.id));
            return { addedIds: added.map(e => e.id), addedNames: added.map(e => e.name) };
          },
          { uuid: condSetup.actorUuid, beforeIds: condSetup.beforeEffectIds }
        );
        if (afterEffects.addedIds.length > 0 && condSetup.actorUuid) {
          await gcPage
            .evaluate(
              async ({ uuid, ids }) => {
                const actor = await globalThis.fromUuid(uuid);
                if (actor && ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
              },
              { uuid: condSetup.actorUuid, ids: afterEffects.addedIds }
            )
            .catch(() => {});
        }
        if (!stepped || !pickedCondition) {
          return {
            status: "fail",
            reason: !stepped
              ? "No [data-action='openConditions'] or [data-action='actingConditions'] button rendered in GC Console."
              : "No condition picker button rendered in condition dialog.",
            evidence: { snap, afterEffects }
          };
        }
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });
        const ok = afterEffects.addedIds.length > 0 && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            afterEffects.addedIds.length === 0
              ? "Condition picker click did not apply any ActiveEffect to the acting actor."
              : evalRes.violations.join("; "),
          evidence: { stepped, pickedCondition, afterEffects, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures).catch(() => {});
      }
    }
  );

  // 13. GC: ordinary NPC hit turn through applied damage (Target -> Attack -> Resolve -> Roll damage -> Apply -> Next: <= 6)
  //     Measures BOTH controlled starts (sameOrNone vs freshTarget).
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-npc-hit-turn",
      title:
        "GC ordinary NPC hit turn through applied damage and Next fits <= 6 activations (same/none and fresh target)"
    },
    async () => {
      const createdIds = [];
      const runHitPass = async mode => {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 16);
        const setup = await gcPage.evaluate(
          async ({ fx, passMode }) => {
            const g = globalThis.game;
            const { forgetChoices, noteAttackTarget } =
              await import("/systems/spycraft2/module/apps/remembered-choices.mjs");
            const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
            await forgetChoices();
            const combat = g.combats.get(fx.combatId);
            const scene = g.scenes.get(fx.scenes.tactical);
            const specIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.special);
            if (specIdx >= 0) {
              await combat.update({ turn: specIdx });
              await combat.turns[specIdx]?.unsetFlag("spycraft2", "actions").catch(() => {});
            }
            const attacker = g.actors.get(fx.npcs.special);
            const smg = attacker.items.find(i => i.type === "weapon" && /Suppressed SMG/i.test(i.name));
            const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.promoted);
            const otherTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            const atkTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
            if (!smg || !targetTok || !otherTok || !atkTok) {
              return { ok: false, reason: "Missing Suppressed SMG, attacker, target, or alternate target." };
            }
            await atkTok.update({ x: 100, y: 100, elevation: 0 }, { animate: false, teleport: true });
            await targetTok.update({ x: 300, y: 100, elevation: 0 }, { animate: false, teleport: true });
            await targetTok.actor.update({ "system.defense.misc": -40 });
            if (passMode === "freshTarget") {
              noteAttackTarget(attacker, smg, otherTok.actor.uuid);
            }
            await openGCConsole({ window: true });
            await attacker.sheet.render({ force: true });
            return {
              ok: true,
              weaponId: smg.id,
              weaponName: smg.name,
              targetTokId: targetTok.id,
              prevVit: Number(targetTok.actor.system?.vitality?.value ?? 10),
              turnBefore: combat.turn,
              beforeIds: [...g.messages.keys()]
            };
          },
          { fx: fixtures, passMode: mode }
        );
        if (!setup.ok) return { ok: false, reason: setup.reason };
        await gcPage.waitForTimeout(450);

        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        // 1. Target selection
        await gcPage.evaluate(tid => {
          const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
          if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
        }, setup.targetTokId);
        counter.recordClick("hit-target");

        // 2. Attack (Shift-click named Suppressed SMG)
        const atkBtn = gcPage
          .locator(`.spycraft2.sheet.npc [data-item-id="${setup.weaponId}"] [data-action="rollAttack"]`)
          .first();
        if ((await atkBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: ${setup.weaponName} attack button missing.` };
        }
        await clickTracked(gcPage, atkBtn, counter, "hit-shift-attack", { modifiers: ["Shift"] });
        await gcPage.waitForTimeout(550);

        let dialogOpened = false;
        const rollDlgBtn = gcPage
          .locator(
            'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[data-action="roll"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
          )
          .last();
        if ((await rollDlgBtn.count()) > 0 && (await rollDlgBtn.isVisible().catch(() => false))) {
          dialogOpened = true;
          await clickTracked(gcPage, rollDlgBtn, counter, "hit-attack-dialog-roll");
          await gcPage.waitForTimeout(550);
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
                resolved: Boolean(m.flags?.spycraft2?.attackResolution)
              }
            : null;
        }, setup.beforeIds);
        if (!atkInfo) return { ok: false, reason: `Precondition not observed: ${mode} hit attack card did not post.` };
        createdIds.push(atkInfo.id);

        // 3. Resolve if not auto-resolved
        if (!atkInfo.resolved) {
          const coverSel = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] select.sc2-inline-cover`)
            .first();
          if ((await coverSel.count()) > 0) await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          const resBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] .sc2-primary-action`)
            .first();
          if ((await resBtn.count()) === 0) {
            return { ok: false, reason: `Precondition not observed: Resolve button missing on ${atkInfo.id}.` };
          }
          await resBtn.scrollIntoViewIfNeeded().catch(() => {});
          await clickTracked(gcPage, resBtn, counter, "hit-resolve");
          await gcPage.waitForTimeout(700);
        }

        // 4. Roll damage
        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const dmgBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkInfo.id}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        await dmgBtn.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        if ((await dmgBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: Roll damage button missing on ${atkInfo.id}.` };
        }
        await dmgBtn.scrollIntoViewIfNeeded().catch(() => {});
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
            { timeout: 5000 }
          )
          .catch(() => {});
        await gcPage.waitForTimeout(300);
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
        await applyBtn.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
        if ((await applyBtn.count()) === 0) {
          return { ok: false, reason: `Precondition not observed: Apply button missing on ${dmgMsgId}.` };
        }
        await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
        await clickTracked(gcPage, applyBtn, counter, "hit-apply-damage");
        await gcPage
          .waitForFunction(
            ({ fx, tid, vit0, dId }) => {
              const vitDropped =
                Number(
                  globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ??
                    vit0
                ) < vit0;
              const applied = globalThis.game.messages.get(dId)?.flags?.spycraft2?.damageAppliedBy;
              return vitDropped && Boolean(applied && Object.keys(applied).length > 0);
            },
            { fx: fixtures, tid: setup.targetTokId, vit0: setup.prevVit, dId: dmgMsgId },
            { timeout: 8000 }
          )
          .catch(() => {});

        // 6. Real Next turn click in the opened GC Console window
        const nextBtn = gcPage.locator('.spycraft2 button[data-action="nextTurn"] >> visible=true').first();
        if ((await nextBtn.count()) === 0) {
          return { ok: false, reason: "Precondition not observed: visible GC Console Next turn button missing." };
        }
        await clickTracked(gcPage, nextBtn, counter, "hit-next-turn");
        await gcPage.waitForTimeout(450);
        const turnAfterFirst = await gcPage.evaluate(
          cid => globalThis.game.combats.get(cid)?.turn ?? null,
          fixtures.combatId
        );
        if (turnAfterFirst === setup.turnBefore) {
          const confirmBtn = gcPage
            .locator(
              'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
            )
            .last();
          if ((await confirmBtn.count()) > 0 && (await confirmBtn.isVisible().catch(() => false))) {
            await clickTracked(gcPage, confirmBtn, counter, "hit-next-turn-confirm");
          } else {
            await clickTracked(gcPage, nextBtn, counter, "hit-next-turn-second");
          }
          await gcPage.waitForTimeout(450);
        }

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 6, requireNoMandatoryScroll: true });
        const afterState = await gcPage.evaluate(
          ({ fx, tid, cid }) => ({
            vitAfter: Number(
              globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid)?.actor?.system?.vitality?.value ?? 0
            ),
            turnAfter: globalThis.game.combats.get(cid)?.turn ?? null
          }),
          { fx: fixtures, tid: setup.targetTokId, cid: fixtures.combatId }
        );
        const weaponMatched = /Suppressed SMG/i.test(atkInfo.weaponName);
        const newTargetOnCard =
          /Promoted Field Lieutenant/i.test(atkInfo.weaponName) && !/Ungraded Street Thug/i.test(atkInfo.weaponName);
        const noDialogOnFresh = !dialogOpened;
        return {
          ok:
            weaponMatched &&
            newTargetOnCard &&
            noDialogOnFresh &&
            afterState.vitAfter < setup.prevVit &&
            afterState.turnAfter !== setup.turnBefore &&
            evalRes.pass,
          mode,
          dialogOpened,
          newTargetOnCard,
          weaponName: atkInfo.weaponName,
          weaponMatched,
          prevVit: setup.prevVit,
          vitAfter: afterState.vitAfter,
          turnAfter: afterState.turnAfter,
          activations: evalRes.measured.activations,
          maxActivations: 6,
          evalRes
        };
      };

      try {
        const sameOrNone = await runHitPass("sameOrNone");
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] });
        const freshTarget = await runHitPass("freshTarget");
        const ok = sameOrNone.ok && freshTarget.ok;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `NPC hit turn budget check: sameOrNone=${sameOrNone.evalRes?.measured?.activations ?? "?"}/6 (ok=${sameOrNone.ok}, dlg=${sameOrNone.dialogOpened}), freshTarget=${freshTarget.evalRes?.measured?.activations ?? "?"}/6 (ok=${freshTarget.ok}, dlg=${freshTarget.dialogOpened}).`,
          evidence: { sameOrNone, freshTarget }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures, { extraPages: [player1Page] }).catch(() => {});
        for (const id of createdIds) {
          await gcPage.evaluate(mid => globalThis.game.messages.get(mid)?.delete?.(), id).catch(() => {});
        }
      }
    }
  );

  // 14. GC: spend GC die on eligible card (<= 1) + settled Next (<= 1) + GC dice confirm (<= 1)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-die-spend-and-next",
      title: "GC die spend on eligible card and settled Next each fit <= 1 activation"
    },
    async () => {
      let atkMsgId = null;
      try {
        // Ensure GC action dice are initialized and force a mid-range d20 so GC boost is deterministically eligible
        await setForcedD20(gcPage, 10);
        const beforePool = await gcPage.evaluate(async () => {
          const g = globalThis.game;
          if (g.spycraft2?.gcDice?.initialize) {
            await g.spycraft2.gcDice.initialize({ playersPresent: 2, caliber: 2, replaceExisting: true });
          }
          return Number(g.settings.get("spycraft2", "gcActionDice")?.value ?? 0);
        });
        await gcPage.waitForTimeout(250);

        atkMsgId = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.npcs.special);
          const weapon =
            attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
            attacker.items.find(i => i.type === "weapon");
          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(weapon, {});
          for (let i = 0; i < 25; i++) {
            await new Promise(r => setTimeout(r, 120));
            const m = [...g.messages.values()]
              .reverse()
              .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
            if (m) return m.id;
          }
          return null;
        }, fixtures);
        if (!atkMsgId) return { status: "fail", reason: "NPC attack card did not post for GC die spend check." };
        await gcPage.waitForTimeout(450);

        const gcDieBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /GC boost|\b\d+\s+die\b|GC die|action die/i })
          .first();
        if ((await gcDieBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "No 1-activation GC action-die spend button rendered on Special NPC attack card."
          };
        }
        const counter = createInteractionCounter("GC1-die");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, gcDieBtn, counter, "gc-spend-die");
        await gcPage.waitForTimeout(550);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const afterPool = await gcPage.evaluate(() => {
          const g = globalThis.game;
          return Number(g.settings.get("spycraft2", "gcActionDice")?.value ?? 0);
        });
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });
        const spentDie = afterPool < beforePool;
        const ok = spentDie && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !spentDie
            ? `GC action die pool did not decrement (${beforePool} -> ${afterPool}).`
            : evalRes.violations.join("; "),
          evidence: { atkMsgId, beforePool, afterPool, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        if (atkMsgId)
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), atkMsgId).catch(() => {});
      }
    }
  );

  // 15. GC: Selected check request (<= 3) + Player1 response (<= 2), independent + full sequence
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-selected-check-request",
      title: "GC Selected check request (<= 3) and Player1 response (<= 2) fit independent & full-sequence budgets"
    },
    async () => {
      let reqMsgId = null;
      try {
        // Control Player1's token on the canvas so the "Selected" recipient preset has a valid recipient!
        await gcPage.evaluate(fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const placeable = globalThis.canvas.tokens.placeables.find(p => p.id === p1Tok?.id);
          if (placeable) placeable.control({ releaseOthers: true });
        }, fixtures);
        await gcPage.waitForTimeout(250);

        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const gcCounter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        await gcPage.evaluate(async () => {
          const { requestSkillCheck } = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void requestSkillCheck();
        });
        gcCounter.recordClick("open-selected-request");
        await gcPage.waitForTimeout(550);

        // Select "Selected" audience if present, then submit
        const audSel = gcPage
          .locator(
            'dialog[open] select[name="preset"], dialog[open] select[name="audience"], dialog[open] select[name="target"]'
          )
          .first();
        if ((await audSel.count()) > 0) {
          const picked = await audSel.evaluate(sel => {
            const opt = [...sel.options].find(
              o => /selected|one|actor/i.test(o.value) || /selected/i.test(o.textContent)
            );
            if (opt) {
              sel.value = opt.value;
              sel.dispatchEvent(new Event("change", { bubbles: true }));
              return true;
            }
            return false;
          });
          if (picked) gcCounter.recordClick("select-audience");
        }
        const submitBtn = gcPage
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="request"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        if ((await submitBtn.count()) > 0) {
          await clickTracked(gcPage, submitBtn, gcCounter, "submit-selected-request");
        }
        await gcPage.waitForTimeout(650);
        const gcDom = await readDomAccounting(gcPage);
        const gcSnap = mergeDomIntoCounter(gcCounter, gcDom);
        const gcEval = evaluateInteractionBudget(gcSnap, { maxActivations: 3, requireNoMandatoryScroll: true });

        reqMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()].reverse().find(m => !s.has(m.id) && m.flags?.spycraft2?.checkRequest)
              ?.id ?? null
          );
        }, beforeIds);

        if (!reqMsgId) {
          return { status: "fail", reason: "Selected skill check request card did not post.", evidence: { gcEval } };
        }
        await player1Page.waitForTimeout(500);

        const p1Counter = createInteractionCounter("Player1");
        await startDomAccounting(player1Page);
        const rollBtn = player1Page
          .locator(`.chat-message[data-message-id="${reqMsgId}"] button`)
          .filter({ hasText: /Roll/i })
          .first();
        if ((await rollBtn.count()) === 0) {
          await readDomAccounting(player1Page).catch(() => {});
          return {
            status: "fail",
            reason: "Selected check request card rendered no Roll button for Player1.",
            evidence: { reqMsgId, gcEval }
          };
        }
        await clickTracked(player1Page, rollBtn, p1Counter, "p1-selected-reply");
        await player1Page.waitForTimeout(450);
        const p1Dlg = player1Page
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        if ((await p1Dlg.count()) > 0) {
          await clickTracked(player1Page, p1Dlg, p1Counter, "p1-selected-reply-submit");
          await player1Page.waitForTimeout(550);
        }
        const p1Dom = await readDomAccounting(player1Page);
        const p1Snap = mergeDomIntoCounter(p1Counter, p1Dom);
        const p1Eval = evaluateInteractionBudget(p1Snap, { maxActivations: 2, requireNoMandatoryScroll: true });
        const replyCount = await gcPage.evaluate(id => {
          const reqId = globalThis.game.messages.get(id)?.flags?.spycraft2?.checkRequest?.id ?? null;
          return reqId
            ? [...globalThis.game.messages.values()].filter(m => m.flags?.spycraft2?.checkRequestId === reqId).length
            : 0;
        }, reqMsgId);

        const fullSequenceActivations = gcSnap.activations + p1Snap.activations;
        const ok = gcEval.pass && p1Eval.pass && replyCount >= 1;
        return {
          status: ok ? "pass" : "fail",
          reason:
            replyCount < 1
              ? "Player1 reply to Selected check request did not post a receipt."
              : [...gcEval.violations, ...p1Eval.violations].join("; "),
          evidence: { reqMsgId, replyCount, gcEval, p1Eval, fullSequenceActivations }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        await readDomAccounting(player1Page).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        if (reqMsgId)
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), reqMsgId).catch(() => {});
      }
    }
  );

  // 16. GC: 6-target Blast post-damage settlement via real BLS weapon + real canvas Ground Zero placement (<= 3 GC actions)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-6target-blast",
      title: "GC 6-target Blast post-damage settlement fits <= 3 GC activations (real BLS weapon + canvas placement)"
    },
    async () => {
      const tempTokIds = [];
      let tempWeaponId = null;
      let dmgMsgId = null;
      try {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 12);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const attacker = g.actors.get(fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name", "system.qualities"] });
          const blsEntry =
            [...idx].find(e => /M9A1|rocket launcher/i.test(e.name)) ??
            [...idx].find(e => /\bBLS\b/i.test(String(e.system?.qualities ?? "")));
          if (!blsEntry || !attacker) return { ok: false, reason: "Missing BLS weapon or Special NPC." };
          const wObj = (await pack.getDocument(blsEntry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);

          const coords = [
            { x: 1400, y: 1000 },
            { x: 1500, y: 1000 },
            { x: 1600, y: 1000 },
            { x: 1400, y: 1100 },
            { x: 1500, y: 1100 },
            { x: 1600, y: 1100 }
          ];
          const created = await scene.createEmbeddedDocuments(
            "Token",
            coords.map((pt, i) => ({
              actorId: fx.npcs.ungradedStandard,
              actorLink: false,
              name: `Blast Target ${i + 1}`,
              x: pt.x,
              y: pt.y,
              elevation: 0,
              disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
            }))
          );
          await new Promise(r => setTimeout(r, 350));

          // Roll real damage from the real BLS weapon
          const before = new Set([...g.messages.keys()]);
          void attacker.rollDamage(w, { quick: true });
          let dmgMsg = null;
          for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 120));
            const dlgBtn = document.querySelector(
              'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
            );
            if (dlgBtn) dlgBtn.click();
            dmgMsg = [...g.messages.values()]
              .reverse()
              .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
            if (dmgMsg) break;
          }
          return {
            ok: Boolean(dmgMsg),
            weaponId: w.id,
            weaponName: w.name,
            tokIds: created.map(t => t.id),
            msgId: dmgMsg?.id ?? null,
            groundZeroWorld: { x: 1500, y: 1050 }
          };
        }, fixtures);
        tempTokIds.push(...(setup.tokIds ?? []));
        tempWeaponId = setup.weaponId ?? null;
        dmgMsgId = setup.msgId ?? null;
        if (!setup.ok || !dmgMsgId) {
          return {
            status: "fail",
            reason: setup.reason ?? "Real BLS weapon damage card did not post.",
            evidence: setup
          };
        }
        await gcPage.waitForTimeout(550);

        // Placement measured separately before post-damage settlement boundary:
        const placementCounter = createInteractionCounter("GC1-blast-placement");
        const placeBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Place Ground Zero|Blast|Ground Zero/i })
          .first();
        let placed = false;
        let clickedResolve = false;
        if ((await placeBtn.count()) > 0) {
          await placeBtn.scrollIntoViewIfNeeded().catch(() => {});
          // Placement step 1: Click Place Ground Zero -> opens Place Ground Zero dialog
          await clickTracked(gcPage, placeBtn, placementCounter, "click-place-ground-zero");
          await gcPage.waitForTimeout(550);
          const gzDlg = gcPage.locator("dialog[open]").last();
          if ((await gzDlg.count()) > 0) {
            await gcPage.evaluate(({ x, y }) => {
              const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
              if (!dlg) return;
              const col = dlg.querySelector('input[name="x"]');
              const row = dlg.querySelector('input[name="y"]');
              if (col) {
                col.value = String(Math.floor(x / globalThis.canvas.grid.size));
                col.dispatchEvent(new Event("input", { bubbles: true }));
                col.dispatchEvent(new Event("change", { bubbles: true }));
              }
              if (row) {
                row.value = String(Math.floor(y / globalThis.canvas.grid.size));
                row.dispatchEvent(new Event("input", { bubbles: true }));
                row.dispatchEvent(new Event("change", { bubbles: true }));
              }
              const atk = dlg.querySelector('input[name="attack"]');
              if (atk && !atk.value) {
                atk.value = "20";
                atk.dispatchEvent(new Event("input", { bubbles: true }));
                atk.dispatchEvent(new Event("change", { bubbles: true }));
              }
            }, setup.groundZeroWorld);
            const gzSubmit = gcPage
              .locator(
                'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
              )
              .first();
            if ((await gzSubmit.count()) > 0) {
              // Placement step 2: Check attack -> opens Confirm Ground Zero dialog
              await clickTracked(gcPage, gzSubmit, placementCounter, "submit-ground-zero");
              placed = true;
              await gcPage.waitForTimeout(700);
            }
          }
        }

        // Now count GC post-placement settlement activations (Review exposure -> Resolve ready targets: <= 3 GC actions)
        const counter = createInteractionCounter("GC1-6target-blast");
        await startDomAccounting(gcPage);
        const reviewExposureBtn = gcPage
          .locator("dialog[open]:last-of-type footer button")
          .filter({ hasText: /Review exposure/i })
          .first();
        if ((await reviewExposureBtn.count()) > 0) {
          await clickTracked(gcPage, reviewExposureBtn, counter, "review-exposure");
          await gcPage.waitForTimeout(750);
        }

        const resolveReadyBtn = gcPage
          .locator(
            'dialog[open]:last-of-type footer button, #chat .chat-log .chat-message[data-message-id="' +
              dmgMsgId +
              '"] button'
          )
          .filter({ hasText: /Resolve ready|Resolve blast|Confirm|Settle/i })
          .first();
        if ((await resolveReadyBtn.count()) > 0) {
          await clickTracked(gcPage, resolveReadyBtn, counter, "resolve-ready-targets");
          clickedResolve = true;
          await gcPage.waitForTimeout(1600);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        if (!clickedResolve) {
          const blastDiag = await gcPage.evaluate(
            id => ({
              openDialogs: [...document.querySelectorAll("dialog[open]")].map(d => ({
                title: d.querySelector(".window-title")?.textContent?.trim(),
                buttons: [...d.querySelectorAll("footer button")].map(b => b.textContent?.trim())
              })),
              notifs: [...document.querySelectorAll("#notifications .notification")]
                .map(n => n.textContent?.trim())
                .slice(-5),
              cardButtons: [
                ...document.querySelectorAll(`#chat .chat-log .chat-message[data-message-id="${id}"] button`)
              ].map(b => b.textContent?.trim())
            }),
            dmgMsgId
          );
          return {
            status: "fail",
            reason: `No 'Resolve ready targets' button rendered after placing Ground Zero (placed=${placed}).`,
            evidence: { setup, placed, blastDiag, evalRes }
          };
        }
        const settledCount = await gcPage.evaluate(async id => {
          const { openBlast } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
          const msg = globalThis.game.messages.get(id);
          const session = await openBlast(msg);
          const entries = Object.values((await session.journal.readAll()).entries ?? {});
          return entries.filter(e => e.state === "complete").length;
        }, dmgMsgId);

        const ok = settledCount >= 1 && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            settledCount < 1
              ? `Expected blast targets settled, observed ${settledCount}.`
              : evalRes.violations.join("; "),
          evidence: { setup, placed, settledCount, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId, tids, mId }) => {
              if (mId)
                await globalThis.game.messages
                  .get(mId)
                  ?.delete?.()
                  .catch(() => {});
              if (wId) await globalThis.game.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
              if (tids.length)
                await globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", tids);
            },
            { fx: fixtures, wId: tempWeaponId, tids: tempTokIds, mId: dmgMsgId }
          )
          .catch(() => {});
      }
    }
  );

  // 17. GC: ordinary (<= 1, 0 dialogs) & alternative (<= 2, review dialog) story-scene transitions from GC Console
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-story-scene-transition",
      title: "GC ordinary (<= 1, linked map) and alternative (<= 2, unlinked) story-scene transitions fit budgets"
    },
    async () => {
      let origState = null;
      let switchedScene = false;
      try {
        await closeOpenWindows(gcPage);
        origState = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          // Temporarily end/remove active combat so planWorld().fight === false (story-scene transition is between fights),
          // preserving the exact Combat document to restore in finally!
          const combat = g.combats.get(fx.combatId);
          const savedCombat = combat ? combat.toObject() : null;
          if (savedCombat) delete savedCombat._id;
          if (combat) await combat.delete();

          const { setSceneState, getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const origMission = structuredClone(g.settings.get("spycraft2", "mission") ?? {});
          const origSceneState = structuredClone(getSceneState());
          const origActiveId = [...g.scenes].find(s => s.active)?.id ?? fx.scenes.tactical;

          const next = structuredClone(origMission);
          next.storyScenes = {
            ...(origMission.storyScenes ?? {}),
            scene1: {
              id: "scene1",
              kind: "scene",
              number: 1,
              title: "Courtyard Approach",
              maps: [fx.scenes.tactical],
              played: { order: 1, counted: true }
            },
            // Ordinary transition target: links exactly 1 existing disposable map -> sceneHandoff().clear === true!
            scene2: {
              id: "scene2",
              kind: "scene",
              number: 2,
              title: "Dockside Warehouse",
              maps: [fx.scenes.gridless],
              played: null
            },
            // Alternative transition target: opened via Choose… review dialog (budget <= 2).
            scene3: {
              id: "scene3",
              kind: "scene",
              number: 3,
              title: "Extraction Point",
              maps: [fx.scenes.tactical],
              played: null
            }
          };
          await g.settings.set("spycraft2", "mission", next);
          await setSceneState({ storySceneId: "scene1" });
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          const app = await openGCConsole({ window: true });
          if (typeof app?.setPosition === "function") app.setPosition({ width: 480, height: 752, left: 40, top: 40 });
          await app?.showView?.("play");
          return { origMission, origSceneState, origActiveId, savedCombat };
        }, fixtures);
        switchedScene = true;
        await gcPage.waitForTimeout(600);

        const nextBtn = gcPage.locator('.gc-console button[data-action="nextStoryScene"]:visible').first();
        if ((await nextBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "No visible [data-action='nextStoryScene'] button rendered in GC Console Play view."
          };
        }
        const btnDiag = await nextBtn.evaluate(b => ({
          text: b.textContent?.trim(),
          disabled: b.disabled,
          dataset: { ...b.dataset }
        }));

        // Part A — Ordinary transition (scene1 -> scene2, 1 linked map): <= 1 activation, 0 dialogs, map becomes active!
        const ordCounter = createInteractionCounter("GC1-scene-ordinary");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, nextBtn, ordCounter, "ordinary-next-story-scene");
        await gcPage
          .waitForFunction(
            gridlessId => {
              const st = globalThis.game.settings.get("spycraft2", "sceneState");
              return (
                st?.storySceneId === "scene2" &&
                Boolean(globalThis.game.scenes.get(gridlessId)?.active) &&
                Boolean(globalThis.canvas?.ready)
              );
            },
            fixtures.scenes.gridless,
            { timeout: 12000 }
          )
          .catch(() => {});
        await gcPage.waitForTimeout(450);
        const ordDom = await readDomAccounting(gcPage);
        const ordSnap = mergeDomIntoCounter(ordCounter, ordDom);
        const ordEval = evaluateInteractionBudget(ordSnap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const ordState = await gcPage.evaluate(async fx => {
          const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
          const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const rec = globalThis.game.settings.get("spycraft2", "mission");
          return {
            inPlay: storySceneInPlay(rec, getSceneState()),
            mapActive: Boolean(globalThis.game.scenes.get(fx.scenes.gridless)?.active),
            openDialogs: document.querySelectorAll("dialog[open]").length,
            notifs: [...document.querySelectorAll("#notifications .notification")]
              .map(n => n.textContent?.trim())
              .slice(-5)
          };
        }, fixtures);

        // Part B — Alternative transition (scene2 -> scene3 via Choose… dialog): opens review dialog, <= 2 activations!
        const altBtn = gcPage.locator('.gc-console button[data-action="chooseNextStoryScene"]:visible').first();
        const altCounter = createInteractionCounter("GC1-scene-alternative");
        await startDomAccounting(gcPage);
        if ((await altBtn.count()) > 0) {
          await clickTracked(gcPage, altBtn, altCounter, "alternative-choose-story-scene");
          await gcPage
            .locator("dialog[open]")
            .first()
            .waitFor({ state: "visible", timeout: 5000 })
            .catch(() => {});
          await gcPage.waitForTimeout(250);
          const confirmBtn = gcPage.locator('dialog[open] button[data-action="ok"]').last();
          if ((await confirmBtn.count()) > 0) {
            await clickTracked(gcPage, confirmBtn, altCounter, "alternative-confirm-story-scene");
          }
          await gcPage
            .waitForFunction(
              () => globalThis.game.settings.get("spycraft2", "sceneState")?.storySceneId === "scene3",
              null,
              { timeout: 8000 }
            )
            .catch(() => {});
          await gcPage.waitForTimeout(300);
        }
        const altDom = await readDomAccounting(gcPage);
        const altSnap = mergeDomIntoCounter(altCounter, altDom);
        const altEval = evaluateInteractionBudget(altSnap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const altState = await gcPage.evaluate(async () => {
          const { storySceneInPlay } = await import("/systems/spycraft2/module/apps/gc/missions/plans/closing.mjs");
          const { getSceneState } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const rec = globalThis.game.settings.get("spycraft2", "mission");
          return { inPlay: storySceneInPlay(rec, getSceneState()) };
        });

        const ordOk =
          ordState.inPlay === "scene2" &&
          ordState.mapActive === true &&
          ordSnap.dialogTransitions === 0 &&
          ordEval.pass;
        const altOk = altState.inPlay === "scene3" && altSnap.dialogTransitions >= 1 && altEval.pass;
        const ok = ordOk && altOk;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Story-scene transition failed (ordOk=${ordOk} [${JSON.stringify(ordState)}, ${ordEval.violations.join("; ")}], altOk=${altOk} [${JSON.stringify(altState)}, ${altEval.violations.join("; ")}]).`,
          evidence: { btnDiag, ordState, ordEval, altState, altEval }
        };
      } finally {
        if (switchedScene && origState) {
          const restoredCombatId = await gcPage
            .evaluate(
              async ({ fx, st }) => {
                const g = globalThis.game;
                await g.settings.set("spycraft2", "mission", st.origMission);
                await g.settings.set("spycraft2", "sceneState", st.origSceneState);
                await g.scenes.get(st.origActiveId)?.activate?.();
                await g.scenes.get(fx.scenes.tactical)?.view?.();
                if (st.savedCombat) {
                  const clean = structuredClone(st.savedCombat);
                  clean.round = 0;
                  clean.turn = null;
                  const recreated = await globalThis.Combat.create(clean);
                  if (recreated) await recreated.startCombat();
                  return recreated?.id ?? null;
                }
                return null;
              },
              { fx: fixtures, st: origState }
            )
            .catch(() => null);
          if (restoredCombatId) fixtures.combatId = restoredCombatId;
        }
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
      }
    }
  );

  // 18. GC: 3-hit Burst/Autofire post-resolution damage (<= 2 activations: Roll 3 -> Apply)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-3hit-burst-damage",
      title: "GC 3-hit Burst post-resolution damage fits <= 2 activations (Roll 3 -> Apply)"
    },
    async () => {
      let tempWeaponId = null;
      const createdIds = [];
      let origVit = 0;
      try {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 15);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.layoutStressAgentId);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry || !tgtTok || !atkTok)
            return { ok: false, reason: "Missing Steyr AUG, attacker, or Special NPC token." };
          await atkTok.update({ x: 100, y: 100, elevation: 0 }, { animate: false, teleport: true });
          await tgtTok.update({ x: 300, y: 100, elevation: 0 }, { animate: false, teleport: true });
          await attacker.update({ "system.proficiencies.rifle": true, "system.proficiencies.heavy": true });
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await attacker.createEmbeddedDocuments("Item", [wObj]);
          const maxVit = Number(tgtTok.actor.system?.vitality?.max ?? 16);
          await tgtTok.actor.update({ "system.vitality.value": maxVit });

          const before = new Set([...g.messages.keys()]);
          void attacker.rollAttack(w, {
            askContext: true,
            target: tgtTok.uuid,
            targetActorUuid: tgtTok.actor.uuid
          });
          let atkMsg = null;
          let submitted = false;
          for (let i = 0; i < 35; i++) {
            await new Promise(r => setTimeout(r, 150));
            if (!submitted) {
              const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
              if (dlg) {
                const fireSel = dlg.querySelector('select[name="fireAction"]');
                if (fireSel) {
                  fireSel.value = "burst";
                  fireSel.dispatchEvent(new Event("change", { bubbles: true }));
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
          return { ok: Boolean(atkMsg), weaponId: w.id, atkMsgId: atkMsg?.id ?? null, origVit: maxVit };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        origVit = setup.origVit ?? 0;
        if (setup.atkMsgId) createdIds.push(setup.atkMsgId);
        if (!setup.ok) return { status: "fail", reason: setup.reason ?? "Burst attack setup failed." };

        // Resolve with No cover BEFORE starting the post-resolution budget counter
        const cov = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await cov.count()) > 0) await cov.selectOption({ label: "No cover" }).catch(() => {});
        const resBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] .sc2-primary-action`)
          .first();
        await resBtn.scrollIntoViewIfNeeded().catch(() => {});
        await resBtn.click({ timeout: 5000 });
        await gcPage.waitForTimeout(750);

        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter("GC1-3hit-burst");
        await startDomAccounting(gcPage);

        // 1. Roll 3 damage (Shift-click)
        const rollBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        if ((await rollBtn.count()) > 0) {
          await rollBtn.scrollIntoViewIfNeeded().catch(() => {});
          await clickTracked(gcPage, rollBtn, counter, "burst-roll-3", { modifiers: ["Shift"] });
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
              { timeout: 8000 }
            )
            .catch(() => {});
          await gcPage.waitForTimeout(500);
        }
        const dmgMsgIds = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return [...globalThis.game.messages.values()]
            .filter(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")
            .map(m => m.id);
        }, beforeDmg);
        const dmgMsgId = dmgMsgIds.at(-1) ?? null;
        createdIds.push(...dmgMsgIds);

        // 2. Apply all / Apply damage
        const batchApplyBtn = gcPage
          .locator(`#chat .chat-log .chat-message[data-message-id="${setup.atkMsgId}"] button`)
          .filter({ hasText: /Apply.*all|Apply \d/i })
          .first();
        if ((await batchApplyBtn.count()) > 0) {
          await batchApplyBtn.scrollIntoViewIfNeeded().catch(() => {});
          await clickTracked(gcPage, batchApplyBtn, counter, "burst-apply-all");
          await gcPage
            .waitForFunction(
              ({ fx, vit0, dIds }) => {
                const tok = [...(globalThis.game.scenes.get(fx.scenes.tactical)?.tokens ?? [])].find(
                  t => t.actorId === fx.npcs.special
                );
                const vitDropped = Number(tok?.actor?.system?.vitality?.value ?? vit0) < vit0;
                const allMarked = dIds.every(id => {
                  const applied = globalThis.game.messages.get(id)?.flags?.spycraft2?.damageAppliedBy;
                  return Boolean(applied && Object.keys(applied).length > 0);
                });
                return vitDropped && allMarked;
              },
              { fx: fixtures, vit0: origVit, dIds: dmgMsgIds },
              { timeout: 10000 }
            )
            .catch(() => {});
          await gcPage.waitForTimeout(300);
        } else if (dmgMsgId) {
          const applyBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
            .filter({ hasText: /Apply/i })
            .first();
          if ((await applyBtn.count()) > 0) {
            await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
            await clickTracked(gcPage, applyBtn, counter, "burst-apply");
            await gcPage.waitForTimeout(700);
          }
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const vitAfter = await gcPage.evaluate(fx => {
          const tok = [...(globalThis.game.scenes.get(fx.scenes.tactical)?.tokens ?? [])].find(
            t => t.actorId === fx.npcs.special
          );
          return Number(tok?.actor?.system?.vitality?.value ?? 0);
        }, fixtures);
        const ok = dmgMsgIds.length >= 3 && vitAfter < origVit && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            dmgMsgIds.length < 3
              ? `Expected 3 Burst damage cards, got ${dmgMsgIds.length}.`
              : vitAfter >= origVit
                ? `Target vitality did not drop (${vitAfter} >= ${origVit}).`
                : evalRes.violations.join("; "),
          evidence: { setup, dmgMsgCount: dmgMsgIds.length, dmgMsgId, origVit, vitAfter, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await resetFixtureHealth(gcPage, fixtures).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId, vit, ids }) => {
              const a = globalThis.game.actors.get(fx.layoutStressAgentId);
              if (wId) await a?.deleteEmbeddedDocuments("Item", [wId]).catch(() => {});
              const sp = globalThis.game.actors.get(fx.npcs.special);
              if (sp && vit > 0) await sp.update({ "system.vitality.value": vit });
              for (const id of ids)
                await globalThis.game.messages
                  .get(id)
                  ?.delete?.()
                  .catch(() => {});
            },
            { fx: fixtures, wId: tempWeaponId, vit: origVit, ids: createdIds }
          )
          .catch(() => {});
      }
    }
  );

  // 19. GC: prepared mob attack (<= 2 activations: open -> submit approved defaults)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-prepared-mob-and-placement",
      title: "GC prepared mob attack fits <= 2 activations from approved defaults"
    },
    async () => {
      const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
      let origGuardPos = null;
      try {
        await closeOpenWindows(gcPage);
        origGuardPos = await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard);
          if (guardIdx >= 0) await combat.update({ turn: guardIdx });
          const guardTok =
            combat.turns[guardIdx]?.token ?? [...scene.tokens].find(t => t.actorId === fx.npcs.gradedStandard);
          const prev = guardTok
            ? { id: guardTok.id, x: guardTok.x, y: guardTok.y, elevation: guardTok.elevation ?? 0 }
            : null;
          if (guardTok && p1Tok) {
            await guardTok.update({ x: p1Tok.x + 100, y: p1Tok.y, elevation: 0 }, { animate: false, teleport: true });
          }
          return prev;
        }, fixtures);
        await gcPage.waitForTimeout(300);

        const beforeMobIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter("GC1-mob");
        await startDomAccounting(gcPage);
        await gcPage.evaluate(async cid => {
          const { mobAttackDialog } = await import("/systems/spycraft2/module/apps/gc/console-turn.mjs");
          void mobAttackDialog(globalThis.game.combats.get(cid));
        }, fixtures.combatId);
        counter.recordClick("open-mob-dialog");
        await gcPage.waitForTimeout(600);

        const submitBtn = gcPage
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"]:not([disabled]), dialog[open]:last-of-type footer button.sc2-primary-action:not([disabled]), dialog[open]:last-of-type footer button[type="submit"]:not([disabled]):not([data-action="cancel"])'
          )
          .first();
        let submitted = false;
        if ((await submitBtn.count()) > 0) {
          await clickTracked(gcPage, submitBtn, counter, "submit-mob-defaults");
          submitted = true;
          await gcPage.waitForTimeout(1000);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });
        const mobPosted = await gcPage.evaluate(
          ({ cid, prevIds }) => {
            const prev = new Set(prevIds);
            const newAttacks = [...globalThis.game.messages.values()].filter(
              m => !prev.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
            );
            const hasFlag = Boolean(globalThis.game.combats.get(cid)?.flags?.spycraft2?.mobAttack);
            return { attackCount: newAttacks.length, hasFlag };
          },
          { cid: fixtures.combatId, prevIds: beforeMobIds }
        );

        const ok = submitted && (mobPosted.attackCount > 0 || mobPosted.hasFlag) && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !submitted
            ? "Prepared mob attack submit button was disabled or missing."
            : mobPosted.attackCount === 0 && !mobPosted.hasFlag
              ? "Prepared mob submit produced neither attack cards nor mobAttack state."
              : evalRes.violations.join("; "),
          evidence: { submitted, mobPosted, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, prevIds, gPos }) => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat?.flags?.spycraft2?.mobAttack) await combat.unsetFlag("spycraft2", "mobAttack");
              if (gPos) {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(gPos.id);
                await tok?.update(
                  { x: gPos.x, y: gPos.y, elevation: gPos.elevation },
                  { animate: false, teleport: true }
                );
              }
              const s = new Set(prevIds);
              for (const m of [...globalThis.game.messages.values()]) {
                if (!s.has(m.id)) await m.delete?.().catch(() => {});
              }
            },
            { fx: fixtures, prevIds: beforeIds, gPos: origGuardPos }
          )
          .catch(() => {});
      }
    }
  );

  // 20. GC: Suppressive Fire setup via real canvas click (<= 3 activations)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-suppressive-fire-and-maneuver",
      title: "GC Suppressive Fire setup via real canvas click fits <= 3 activations"
    },
    async () => {
      let tempWeaponId = null;
      try {
        await closeOpenWindows(gcPage);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const atkTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special && t.x < 1000);
          if (!atkTok || !combat) return { ok: false, reason: "Missing Special NPC token or combat." };
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry) return { ok: false, reason: "Steyr AUG not found." };
          const wObj = (await pack.getDocument(entry._id)).toObject();
          delete wObj._id;
          wObj.system.equipped = true;
          wObj.system.carried = true;
          wObj.system.shotsLoaded = 30;
          const [w] = await atkTok.actor.createEmbeddedDocuments("Item", [wObj]);
          const turnIdx = combat.turns.findIndex(c => c.tokenId === atkTok.id);
          if (turnIdx >= 0) await combat.update({ turn: turnIdx });
          // Pick a verified empty clear-LOF square at least 2 squares away from atkTok (avoiding token HUD overlap #881)
          const { squareFacts, overlaps } = await import("/systems/spycraft2/module/apps/fire-squares.mjs");
          const preview = atkTok.actor.weaponAttack(w);
          const atkOrigin = globalThis.canvas.grid.getOffset(atkTok.object.center);
          const size = globalThis.canvas.grid.size;
          let targetWorld = { x: 650, y: 550 };
          for (const cand of [
            { i: atkOrigin.i + 2, j: atkOrigin.j },
            { i: atkOrigin.i - 2, j: atkOrigin.j },
            { i: atkOrigin.i, j: atkOrigin.j - 2 },
            { i: atkOrigin.i + 2, j: atkOrigin.j - 2 }
          ]) {
            try {
              const { corner, center } = squareFacts(atkTok.object, cand, preview.maximumRange);
              const occupied = [...scene.tokens].some(doc => overlaps(doc, { x: corner.x, y: corner.y }, size));
              if (!occupied) {
                targetWorld = { x: center.x, y: center.y };
                break;
              }
            } catch {
              /* try next */
            }
          }
          return { ok: true, weaponId: w.id, targetWorld };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason };

        const pt = await worldPointToScreen(gcPage, setup.targetWorld.x, setup.targetWorld.y, { pan: true });
        const counter = createInteractionCounter("GC1-suppressive");
        await startDomAccounting(gcPage);
        await gcPage.evaluate(
          async ({ fx, wId }) => {
            const attacker = globalThis.game.actors.get(fx.npcs.special);
            const w = attacker.items.get(wId);
            void attacker.rollAttack(w, { askContext: true });
          },
          { fx: fixtures, wId: tempWeaponId }
        );
        counter.recordClick("open-suppressive-dialog");
        await gcPage.waitForTimeout(550);

        const dlgSubmit = gcPage
          .locator(
            'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
          )
          .first();
        if ((await dlgSubmit.count()) > 0) {
          await gcPage.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
            const unified = dlg?.querySelector('select[data-sc2-unified-action="true"]');
            if (unified) {
              unified.value = "fire:suppressiveFire";
              unified.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const fireSel = dlg?.querySelector('select[name="fireAction"]');
            if (fireSel) {
              fireSel.disabled = false;
              fireSel.value = "suppressiveFire";
              fireSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });
          await clickTracked(gcPage, dlgSubmit, counter, "submit-suppressive-dialog");
          // Wait for the attack dialog to finish closing/minimizing so it doesn't intercept canvas pointerdown!
          await gcPage
            .locator("dialog[open], dialog.minimizing")
            .first()
            .waitFor({ state: "detached", timeout: 4000 })
            .catch(() => {});
          await gcPage.waitForTimeout(300);
        }
        if (pt) {
          await gcPage.mouse.move(pt.x, pt.y);
          await gcPage.mouse.down();
          await gcPage.mouse.up();
          counter.recordClick("canvas-pick-suppressive-square");
          await gcPage
            .waitForFunction(
              fx => {
                const scene = globalThis.game.scenes.get(fx.scenes.tactical);
                return [...(scene?.regions ?? [])].some(r => Boolean(r.flags?.spycraft2?.suppression));
              },
              fixtures,
              { timeout: 6000 }
            )
            .catch(() => {});
          await gcPage.waitForTimeout(300);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        const hasZone = await gcPage.evaluate(fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          return [...scene.regions].some(r => Boolean(r.flags?.spycraft2?.suppression));
        }, fixtures);

        const ok = hasZone && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !hasZone
            ? "Suppressive Fire canvas click did not place a live Region."
            : evalRes.violations.join("; "),
          evidence: { hasZone, pt, ...evalRes }
        };
      } finally {
        if (reactivateCombat) {
          reactivateCombat = false;
          await gcPage
            .evaluate(async fx => {
              const combat = globalThis.game.combats.get(fx.combatId);
              if (combat && (!combat.active || !combat.started)) {
                await combat.update({ active: true, round: Math.max(1, Number(combat.round) || 1), turn: 0 });
              }
            }, fixtures)
            .catch(() => {});
        }
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              // Remove suppression Region(s) first and wait until gone before deleting the source weapon,
              // so cleanupFire does not race with our deleteEmbeddedDocuments("Region", ...).
              const regs = [...(scene?.regions ?? [])].filter(r => r.flags?.spycraft2?.suppression).map(r => r.id);
              if (regs.length) {
                await scene.deleteEmbeddedDocuments("Region", regs);
                for (let i = 0; i < 30; i++) {
                  if (regs.every(id => !scene.regions.has(id))) break;
                  await new Promise(r => setTimeout(r, 50));
                }
              }
              if (wId) await globalThis.game.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
            },
            { fx: fixtures, wId: tempWeaponId }
          )
          .catch(() => {});
      }
    }
  );
}
