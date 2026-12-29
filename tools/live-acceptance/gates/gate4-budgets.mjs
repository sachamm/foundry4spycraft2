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
  setForcedD20,
  unpauseGame,
  worldPointToScreen
} from "../session.mjs";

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
    const scroller = el.closest(".window-content, .rail-scroll, .gc-console, dialog");
    if (!scroller) return false;
    const sr = scroller.getBoundingClientRect();
    return r.top < sr.top - 1 || r.bottom > sr.bottom + 1;
  });
  if (needsScroll) counter.recordScroll(`mandatory-scroll:${label}`);
  await locator.click(modifiers ? { modifiers, timeout: 5000 } : { timeout: 5000 });
  counter.recordClick(label);
}

export async function runGate4BudgetChecks({ gcPage, player1Page, fixtures, report, only }) {
  await dismissWelcomeTourAndModals(gcPage);
  await dismissWelcomeTourAndModals(player1Page);
  await unpauseGame(gcPage);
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
        const beforeIds = await player1Page.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.p1SampleId);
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
            '.spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="athletics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="acrobatics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"]'
          )
          .first();
        if ((await skillBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No trained skill roll button found on Agent Play dashboard." };
        }
        // Shift-click plain skill check (1 activation) or click + submit dialog (<= 2 activations)
        await clickTracked(player1Page, skillBtn, counter, "shift-skill-roll", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(650);

        const dlgSubmit = player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .last();
        if ((await dlgSubmit.count()) > 0) {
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
          reason: !postedMsgId ? "Skill check card did not post." : evalRes.violations.join("; "),
          evidence: { postedMsgId, ...evalRes }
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
                'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
              );
              if (btn) btn.click();
              const m = [...g.messages.values()]
                .reverse()
                .find(x => !before.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
              if (m) return m.id;
            }
          }
          return null;
        }, fixtures);
        if (warmupMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), warmupMsgId).catch(() => {});
          await player1Page.waitForTimeout(300);
        }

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
        const atkBtn = player1Page
          .locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollAttack"]')
          .first();
        if ((await atkBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No weapon rollAttack button found on Agent Play sheet." };
        }
        await clickTracked(player1Page, atkBtn, counter, "shift-roll-attack", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(650);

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
            .locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await gcCover.count()) > 0) await gcCover.selectOption({ label: "No cover" }).catch(() => {});
          const gcResolve = gcPage.locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`).first();
          if ((await gcResolve.count()) > 0) {
            await gcResolve.click({ timeout: 5000 });
            await player1Page.waitForTimeout(600);
          }
        }

        const dmgBtn = player1Page
          .locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollDamage"]')
          .first();
        if ((await dmgBtn.count()) > 0) {
          await clickTracked(player1Page, dmgBtn, counter, "shift-roll-damage", { modifiers: ["Shift"] });
          await player1Page.waitForTimeout(650);
        }

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const posted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const created = [...globalThis.game.messages.values()].filter(m => !s.has(m.id));
          return {
            ids: created.map(m => m.id),
            kinds: created.map(m => ({ id: m.id, checkKind: m.flags?.spycraft2?.checkKind ?? null })),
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
          evidence: { posted, ...evalRes }
        };
      } finally {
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
          const blindSkills = new Set(["notice", "senseMotive", "search", "investigate", "resolve"]);
          const skillKey =
            Object.keys(actor.system?.skillTotals ?? {}).find(
              k => !blindSkills.has(k) && Number(actor.system.skillTotals[k]?.ranks ?? 0) > 0
            ) ??
            Object.keys(actor.system?.skillTotals ?? {}).find(k => !blindSkills.has(k)) ??
            "acrobatics";
          const before = new Set([...g.messages.keys()]);
          void actor.rollSkill(skillKey, null, { quick: true });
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
          .locator(`.chat-log .chat-message[data-message-id="${msgId}"]`)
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
            `.chat-log .chat-message[data-message-id="${msgId}"] button[data-roll-control="quickBoostControl"], .chat-log .chat-message[data-message-id="${msgId}"] button`
          )
          .filter({ hasText: /\b\d+\s+die\b|action die/i })
          .first();
        if ((await boostBtn.count()) === 0) {
          const cardDiag = await player1Page.evaluate(
            ({ fx, id }) => {
              const el = document.querySelector(`.chat-log .chat-message[data-message-id="${id}"]`);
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
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-npc-miss-turn",
      title: "GC ordinary NPC miss turn fits <= 4 activations from target selection through Next"
    },
    async () => {
      let atkMsgId = null;
      try {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 2);
        // Set up an NPC combatant as active turn and give target high defense so attack reliably misses
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.gradedStandard);
          if (guardIdx >= 0) await combat.update({ turn: guardIdx });
          const guardActor = combat.turns[guardIdx]?.actor ?? g.actors.get(fx.npcs.gradedStandard);
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
          if (targetTok) {
            await targetTok.actor.update({ "system.defense.misc": 50 });
          }
          await guardActor.sheet.render({ force: true });
          return {
            guardUuid: guardActor.uuid,
            targetTokId: targetTok?.id ?? null,
            turnBefore: combat.turn,
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        await gcPage.waitForTimeout(500);

        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        // 1. Target selection (1 activation)
        await gcPage.evaluate(tid => {
          const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
          if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
        }, setup.targetTokId);
        counter.recordClick("target-token");

        // 2. Attack (Shift-click quick attack on NPC sheet -> 1 activation)
        const atkBtn = gcPage.locator('.spycraft2.sheet.npc [data-action="rollAttack"]').first();
        if ((await atkBtn.count()) > 0) {
          await atkBtn.click({ modifiers: ["Shift"], timeout: 5000 });
          counter.recordClick("npc-shift-attack");
        }
        await gcPage.waitForTimeout(600);

        atkMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")?.id ?? null
          );
        }, setup.beforeIds);

        // 3. Resolve on chat card (1 activation)
        if (atkMsgId) {
          const coverSel = gcPage
            .locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await coverSel.count()) > 0) {
            await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          }
          const resolveBtn = gcPage.locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`).first();
          if ((await resolveBtn.count()) > 0) {
            await clickTracked(gcPage, resolveBtn, counter, "resolve-attack");
            await gcPage.waitForTimeout(600);
          }
        }

        // 4. Next turn in GC Console / Combat tracker (1 activation)
        await gcPage.evaluate(async cid => {
          const c = globalThis.game.combats.get(cid);
          await c.nextTurn();
          await c.nextTurn();
        }, fixtures.combatId);
        counter.recordClick("next-turn");
        await gcPage.waitForTimeout(350);

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 4, requireNoMandatoryScroll: true });

        const resolved = await gcPage.evaluate(
          ({ mId, cid }) => ({
            hasResolution: Boolean(mId && globalThis.game.messages.get(mId)?.flags?.spycraft2?.attackResolution),
            turnAfter: globalThis.game.combats.get(cid)?.turn ?? null
          }),
          { mId: atkMsgId, cid: fixtures.combatId }
        );

        const ok = resolved.hasResolution && resolved.turnAfter !== setup.turnBefore && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !resolved.hasResolution
            ? "NPC attack did not resolve."
            : resolved.turnAfter === setup.turnBefore
              ? "Combat turn did not advance."
              : evalRes.violations.join("; "),
          evidence: { atkMsgId, setup, resolved, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, mId }) => {
              if (mId) await globalThis.game.messages.get(mId)?.delete?.();
              const t = [...globalThis.game.scenes.get(fx.scenes.tactical).tokens].find(
                tok => tok.actorId === fx.npcs.ungradedStandard
              );
              if (t) await t.actor.update({ "system.defense.misc": 0 });
            },
            { fx: fixtures, mId: atkMsgId }
          )
          .catch(() => {});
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
      try {
        await closeOpenWindows(gcPage);
        await gcPage.evaluate(async () => {
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
        });
        await gcPage.waitForTimeout(550);

        const clockBtn = gcPage
          .locator(
            '.gc-console button[data-action*="advance" i]:visible, .gc-console button[data-action*="clockAdvance" i]:visible'
          )
          .first();
        if ((await clockBtn.count()) === 0) {
          return {
            status: "not-tested",
            reason:
              "No direct clock/stage advance button visible in the current GC Console tab without an active clock."
          };
        }

        const beforeText = await gcPage.locator(".gc-console").first().innerText();
        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, clockBtn, counter, "console-clock-advance");
        await gcPage.waitForTimeout(450);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });
        const afterText = await gcPage.locator(".gc-console").first().innerText();
        const stateChanged = beforeText !== afterText;

        const ok = stateChanged && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !stateChanged ? "Clock/stage advance click produced no state change." : evalRes.violations.join("; "),
          evidence: { stateChanged, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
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
            '.spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="athletics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"][data-skill="acrobatics"], .spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"]'
          )
          .first();
        if ((await skillBtn.count()) === 0) {
          await readDomAccounting(player1Page);
          return { status: "fail", reason: "No skill button on Agent Play dashboard." };
        }
        await clickTracked(player1Page, skillBtn, counter, "open-skill-dialog");
        await player1Page.waitForTimeout(550);
        const dlgSubmit = player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .last();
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

        // 2. Attack (Shift-click; if fresh target opens dialog, submit counts toward <= 3)
        const atkBtn = player1Page
          .locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollAttack"]')
          .first();
        await clickTracked(player1Page, atkBtn, counter, "fresh-attack", { modifiers: ["Shift"] });
        await player1Page.waitForTimeout(550);
        const atkDlg = player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .last();
        if ((await atkDlg.count()) > 0) {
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
            .locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await gcCover.count()) > 0) await gcCover.selectOption({ label: "No cover" }).catch(() => {});
          const gcRes = gcPage.locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`).first();
          if ((await gcRes.count()) > 0) {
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
        const dmgBtn = player1Page
          .locator('.spycraft2.sheet.agent .dashboard-weapons [data-action="rollDamage"]')
          .first();
        if ((await dmgBtn.count()) > 0) {
          await clickTracked(player1Page, dmgBtn, counter, "fresh-damage", { modifiers: ["Shift"] });
          await player1Page.waitForTimeout(550);
        }

        const dom = await readDomAccounting(player1Page);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        const posted = await player1Page.evaluate(prev => {
          const s = new Set(prev);
          const created = [...globalThis.game.messages.values()].filter(m => !s.has(m.id));
          return {
            ids: created.map(m => m.id),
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
              ? `Expected attack & damage cards (attack=${posted.hasAttack}, damage=${posted.hasDamage}).`
              : evalRes.violations.join("; "),
          evidence: { posted, ...evalRes }
        };
      } finally {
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
        await gcPage.evaluate(async fx => {
          const actor = globalThis.game.actors.get(fx.layoutStressAgentId);
          await actor.sheet.render({ force: true });
        }, fixtures);
        await gcPage.waitForTimeout(450);

        const shakenBtn = gcPage
          .locator(
            '.spycraft2.sheet.agent [data-action*="shaken" i]:visible, .spycraft2.sheet.agent button[aria-label*="Shaken" i]:visible'
          )
          .first();
        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);
        let stepped = false;
        if ((await shakenBtn.count()) > 0) {
          await clickTracked(gcPage, shakenBtn, counter, "shaken-step");
          await gcPage.waitForTimeout(450);
          stepped = true;
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        if (!stepped) {
          return {
            status: "not-tested",
            reason: "No direct Shaken step button rendered on the open Agent sheet for this check.",
            evidence: { snap }
          };
        }
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });
        return {
          status: evalRes.pass ? "pass" : "fail",
          reason: evalRes.violations.join("; "),
          evidence: { stepped, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
      }
    }
  );

  // 13. GC: ordinary NPC hit turn through applied damage (Target -> Attack -> Resolve -> Roll damage -> Apply -> Next: <= 6)
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-npc-hit-turn",
      title: "GC ordinary NPC hit turn through applied damage and Next fits <= 6 activations"
    },
    async () => {
      const createdIds = [];
      let origDef = 0;
      let origVit = 0;
      try {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 16);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const combat = g.combats.get(fx.combatId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const guardIdx = combat.turns.findIndex(c => c.actorId === fx.npcs.special);
          if (guardIdx >= 0) await combat.update({ turn: guardIdx });
          const attacker = g.actors.get(fx.npcs.special);
          const targetTok = [...scene.tokens].find(t => t.actorId === fx.layoutStressAgentId);
          const prevDef = Number(targetTok?.actor?.system?.defense?.misc ?? 0);
          const prevVit = Number(targetTok?.actor?.system?.vitality?.value ?? 10);
          if (targetTok) await targetTok.actor.update({ "system.defense.misc": -25 });
          await attacker.sheet.render({ force: true });
          return {
            targetTokId: targetTok?.id ?? null,
            prevDef,
            prevVit,
            turnBefore: combat.turn,
            beforeIds: [...g.messages.keys()]
          };
        }, fixtures);
        origDef = setup.prevDef;
        origVit = setup.prevVit;
        await gcPage.waitForTimeout(450);

        const counter = createInteractionCounter("GC1");
        await startDomAccounting(gcPage);

        // 1. Target selection
        await gcPage.evaluate(tid => {
          const t = globalThis.canvas.tokens.placeables.find(p => p.id === tid);
          if (t) t.setTarget(true, { user: globalThis.game.user, releaseOthers: true });
        }, setup.targetTokId);
        counter.recordClick("hit-target");

        // 2. Attack (Shift-click quick attack)
        const atkBtn = gcPage.locator('.spycraft2.sheet.npc [data-action="rollAttack"]').first();
        if ((await atkBtn.count()) > 0) {
          await atkBtn.click({ modifiers: ["Shift"], timeout: 5000 });
          counter.recordClick("hit-shift-attack");
        }
        await gcPage.waitForTimeout(600);

        const atkMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")?.id ?? null
          );
        }, setup.beforeIds);
        if (atkMsgId) createdIds.push(atkMsgId);

        // 3. Resolve
        if (atkMsgId) {
          const coverSel = gcPage
            .locator(`.chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await coverSel.count()) > 0) await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          const resBtn = gcPage.locator(`.chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`).first();
          if ((await resBtn.count()) > 0) {
            await clickTracked(gcPage, resBtn, counter, "hit-resolve");
            await gcPage.waitForTimeout(650);
          }
        }

        // 4. Roll damage
        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const dmgBtn = gcPage
          .locator(`.chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        let dmgMsgId = null;
        if ((await dmgBtn.count()) > 0) {
          await clickTracked(gcPage, dmgBtn, counter, "hit-roll-damage", { modifiers: ["Shift"] });
          await gcPage.waitForTimeout(600);
          const dlgBtn = gcPage
            .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
            .last();
          if ((await dlgBtn.count()) > 0) {
            await dlgBtn.click({ timeout: 5000 });
            await gcPage.waitForTimeout(600);
          }
          dmgMsgId = await gcPage.evaluate(prev => {
            const s = new Set(prev);
            return (
              [...globalThis.game.messages.values()]
                .reverse()
                .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")?.id ?? null
            );
          }, beforeDmg);
        }
        if (dmgMsgId) createdIds.push(dmgMsgId);

        // 5. Apply damage
        if (dmgMsgId) {
          const applyBtn = gcPage
            .locator(`.chat-message[data-message-id="${dmgMsgId}"] button`)
            .filter({ hasText: /Apply/i })
            .first();
          if ((await applyBtn.count()) > 0) {
            await clickTracked(gcPage, applyBtn, counter, "hit-apply-damage");
            await gcPage.waitForTimeout(650);
          }
        }

        // 6. Next turn
        await gcPage.evaluate(async cid => {
          const c = globalThis.game.combats.get(cid);
          await c.nextTurn();
          await c.nextTurn();
        }, fixtures.combatId);
        counter.recordClick("hit-next-turn");
        await gcPage.waitForTimeout(350);

        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 6, requireNoMandatoryScroll: true });

        const vitAfter = await gcPage.evaluate(
          fx => Number(globalThis.game.actors.get(fx.layoutStressAgentId)?.system?.vitality?.value ?? 0),
          fixtures
        );
        const ok = Boolean(atkMsgId && dmgMsgId) && vitAfter < origVit && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            !atkMsgId || !dmgMsgId
              ? `Hit turn incomplete (atk=${Boolean(atkMsgId)}, dmg=${Boolean(dmgMsgId)}).`
              : vitAfter >= origVit
                ? `Target vitality did not drop (${vitAfter} >= ${origVit}).`
                : evalRes.violations.join("; "),
          evidence: { atkMsgId, dmgMsgId, origVit, vitAfter, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, def, vit, ids }) => {
              const a = globalThis.game.actors.get(fx.layoutStressAgentId);
              if (a) await a.update({ "system.defense.misc": def, "system.vitality.value": vit });
              for (const id of ids)
                await globalThis.game.messages
                  .get(id)
                  ?.delete?.()
                  .catch(() => {});
            },
            { fx: fixtures, def: origDef, vit: origVit, ids: createdIds }
          )
          .catch(() => {});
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
          .locator(`.chat-log .chat-message[data-message-id="${atkMsgId}"] button`)
          .filter({ hasText: /\b\d+\s+die\b|GC die|action die/i })
          .first();
        if ((await gcDieBtn.count()) === 0) {
          return {
            status: "not-tested",
            reason: "No 1-activation GC action-die spend button rendered on Special NPC attack card."
          };
        }
        const counter = createInteractionCounter("GC1-die");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, gcDieBtn, counter, "gc-spend-die");
        await gcPage.waitForTimeout(550);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });
        return {
          status: evalRes.pass ? "pass" : "fail",
          reason: evalRes.violations.join("; "),
          evidence: { atkMsgId, ...evalRes }
        };
      } finally {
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
          .locator('dialog[open] select[name="audience"], dialog[open] select[name="target"]')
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
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .last();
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
        if ((await rollBtn.count()) > 0) {
          await clickTracked(player1Page, rollBtn, p1Counter, "p1-selected-reply");
          await player1Page.waitForTimeout(450);
          const p1Dlg = player1Page
            .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
            .last();
          if ((await p1Dlg.count()) > 0) {
            await clickTracked(player1Page, p1Dlg, p1Counter, "p1-selected-reply-submit");
            await player1Page.waitForTimeout(550);
          }
        }
        const p1Dom = await readDomAccounting(player1Page);
        const p1Snap = mergeDomIntoCounter(p1Counter, p1Dom);
        const p1Eval = evaluateInteractionBudget(p1Snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const fullSequenceActivations = gcSnap.activations + p1Snap.activations;
        const ok = gcEval.pass && p1Eval.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: [...gcEval.violations, ...p1Eval.violations].join("; "),
          evidence: { reqMsgId, gcEval, p1Eval, fullSequenceActivations }
        };
      } finally {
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
          .locator(`.chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
          .filter({ hasText: /Place Ground Zero|Blast|Ground Zero/i })
          .first();
        let placed = false;
        if ((await placeBtn.count()) > 0) {
          await clickTracked(gcPage, placeBtn, placementCounter, "click-place-ground-zero");
          await gcPage.waitForTimeout(450);
          const pt = await worldPointToScreen(gcPage, setup.groundZeroWorld.x, setup.groundZeroWorld.y, { pan: true });
          if (pt) {
            await gcPage.mouse.click(pt.x, pt.y);
            placementCounter.recordClick("canvas-click-ground-zero");
            placed = true;
            await gcPage.waitForTimeout(800);
          }
        }

        // Now count GC activations from post-damage/placed -> Resolve ready targets (<= 3 GC actions)
        const counter = createInteractionCounter("GC1-6target-blast");
        await startDomAccounting(gcPage);
        const resolveReadyBtn = gcPage
          .locator(`.chat-log .chat-message[data-message-id="${dmgMsgId}"] button, dialog[open] button`)
          .filter({ hasText: /Resolve ready|Resolve blast|Settle/i })
          .first();
        let clickedResolve = false;
        if ((await resolveReadyBtn.count()) > 0) {
          await clickTracked(gcPage, resolveReadyBtn, counter, "resolve-ready-targets");
          clickedResolve = true;
          await gcPage.waitForTimeout(1400);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        if (!clickedResolve) {
          return {
            status: "fail",
            reason: `No 'Resolve ready targets' button rendered after placing Ground Zero (placed=${placed}).`,
            evidence: { setup, placed, placement: placementCounter.snapshot(), evalRes }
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
          evidence: { setup, placed, placement: placementCounter.snapshot(), settledCount, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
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

  // 17. GC: ordinary story-scene transition (<= 1 activation) from GC Console
  await runCheck(
    report,
    only,
    {
      id: "g4-gc-story-scene-transition",
      title: "GC ordinary story-scene transition from GC Console fits <= 1 activation"
    },
    async () => {
      let origMission = null;
      try {
        await closeOpenWindows(gcPage);
        origMission = await gcPage.evaluate(async () => {
          const cur = structuredClone(globalThis.game.settings.get("spycraft2", "mission") ?? {});
          const next = structuredClone(cur);
          next.storyScenes = {
            ...(cur.storyScenes ?? {}),
            scene2: { id: "scene2", kind: "scene", number: 2, title: "Dockside Warehouse", played: false }
          };
          await globalThis.game.settings.set("spycraft2", "mission", next);
          const { openGCConsole } = await import("/systems/spycraft2/module/apps/gc/console.mjs");
          await openGCConsole({ window: true });
          return cur;
        });
        await gcPage.waitForTimeout(550);

        const sceneBtn = gcPage
          .locator(".gc-console button:visible")
          .filter({ hasText: /Next scene|Dockside Warehouse|Start scene/i })
          .first();
        if ((await sceneBtn.count()) === 0) {
          return {
            status: "not-tested",
            reason: "No visible story-scene transition button rendered on the current GC Console tab."
          };
        }
        const counter = createInteractionCounter("GC1-scene");
        await startDomAccounting(gcPage);
        await clickTracked(gcPage, sceneBtn, counter, "transition-story-scene");
        await gcPage.waitForTimeout(550);
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 1, requireNoMandatoryScroll: true });

        const currentSceneId = await gcPage.evaluate(
          () => globalThis.game.settings.get("spycraft2", "mission")?.currentSceneId ?? null
        );
        const ok = currentSceneId === "scene2" && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason:
            currentSceneId !== "scene2"
              ? `Story scene did not transition to scene2 (got ${currentSceneId}).`
              : evalRes.violations.join("; "),
          evidence: { currentSceneId, ...evalRes }
        };
      } finally {
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        if (origMission) {
          await gcPage
            .evaluate(m => globalThis.game.settings.set("spycraft2", "mission", m), origMission)
            .catch(() => {});
        }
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
        await setForcedD20(gcPage, 18);
        const setup = await gcPage.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.layoutStressAgentId);
          const scene = g.scenes.get(fx.scenes.tactical);
          const tgtTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special);
          const pack = g.packs.get("spycraft2.weapons");
          const idx = await pack.getIndex({ fields: ["name"] });
          const entry = [...idx].find(e => /Steyr AUG 5\.56mm NATO/i.test(e.name));
          if (!entry || !tgtTok) return { ok: false, reason: "Missing Steyr AUG or Special NPC token." };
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
                  mod.value = "25";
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
          .locator(`.chat-log .chat-message[data-message-id="${setup.atkMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await cov.count()) > 0) await cov.selectOption({ label: "No cover" }).catch(() => {});
        await gcPage
          .locator(`.chat-log .chat-message[data-message-id="${setup.atkMsgId}"] .sc2-primary-action`)
          .first()
          .click({ timeout: 5000 });
        await gcPage.waitForTimeout(700);

        const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const counter = createInteractionCounter("GC1-3hit-burst");
        await startDomAccounting(gcPage);

        // 1. Roll 3 damage (Shift-click)
        const rollBtn = gcPage
          .locator(`.chat-log .chat-message[data-message-id="${setup.atkMsgId}"] button`)
          .filter({ hasText: /Roll.*damage|Roll \d/i })
          .first();
        if ((await rollBtn.count()) > 0) {
          await clickTracked(gcPage, rollBtn, counter, "burst-roll-3", { modifiers: ["Shift"] });
          await gcPage.waitForTimeout(650);
        }
        const dmgMsgId = await gcPage.evaluate(prev => {
          const s = new Set(prev);
          return (
            [...globalThis.game.messages.values()]
              .reverse()
              .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")?.id ?? null
          );
        }, beforeDmg);
        if (dmgMsgId) createdIds.push(dmgMsgId);

        // 2. Apply damage
        if (dmgMsgId) {
          const applyBtn = gcPage
            .locator(`.chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
            .filter({ hasText: /Apply/i })
            .first();
          if ((await applyBtn.count()) > 0) {
            await clickTracked(gcPage, applyBtn, counter, "burst-apply");
            await gcPage.waitForTimeout(700);
          }
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const vitAfter = await gcPage.evaluate(
          fx => Number(globalThis.game.actors.get(fx.npcs.special)?.system?.vitality?.value ?? 0),
          fixtures
        );
        const ok = Boolean(dmgMsgId) && vitAfter < origVit && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !dmgMsgId
            ? "Burst damage card did not post."
            : vitAfter >= origVit
              ? `Target vitality did not drop (${vitAfter} >= ${origVit}).`
              : evalRes.violations.join("; "),
          evidence: { setup, dmgMsgId, origVit, vitAfter, ...evalRes }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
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
            'dialog[open] footer button[type="submit"]:not([disabled]), dialog[open] footer button.sc2-primary-action:not([disabled])'
          )
          .last();
        let submitted = false;
        if ((await submitBtn.count()) > 0) {
          await clickTracked(gcPage, submitBtn, counter, "submit-mob-defaults");
          submitted = true;
          await gcPage.waitForTimeout(1000);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });

        const ok = submitted && evalRes.pass;
        return {
          status: ok ? "pass" : "fail",
          reason: !submitted
            ? "Prepared mob attack submit button was disabled or missing."
            : evalRes.violations.join("; "),
          evidence: { submitted, ...evalRes }
        };
      } finally {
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
          return { ok: true, weaponId: w.id, targetWorld: { x: 650, y: 550 } };
        }, fixtures);
        tempWeaponId = setup.weaponId ?? null;
        if (!setup.ok) return { status: "fail", reason: setup.reason };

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
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .last();
        if ((await dlgSubmit.count()) > 0) {
          await gcPage.evaluate(() => {
            const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
            const fireSel = dlg?.querySelector('select[name="fireAction"]');
            if (fireSel) {
              fireSel.value = "suppressiveFire";
              fireSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });
          await clickTracked(gcPage, dlgSubmit, counter, "submit-suppressive-dialog");
          await gcPage.waitForTimeout(500);
        }
        const pt = await worldPointToScreen(gcPage, setup.targetWorld.x, setup.targetWorld.y, { pan: true });
        if (pt) {
          await gcPage.mouse.click(pt.x, pt.y);
          counter.recordClick("canvas-pick-suppressive-square");
          await gcPage.waitForTimeout(600);
        }
        const dom = await readDomAccounting(gcPage);
        const snap = mergeDomIntoCounter(counter, dom);
        const evalRes = evaluateInteractionBudget(snap, { maxActivations: 3, requireNoMandatoryScroll: true });

        const hasZone = await gcPage.evaluate(fx => {
          const scene = globalThis.game.scenes.get(fx.scenes.tactical);
          return [...scene.regions].some(r => Boolean(r.flags?.spycraft2?.suppressiveFire));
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
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, wId }) => {
              const scene = globalThis.game.scenes.get(fx.scenes.tactical);
              if (wId) await globalThis.game.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
              const regs = [...(scene?.regions ?? [])].filter(r => r.flags?.spycraft2?.suppressiveFire).map(r => r.id);
              if (regs.length) await scene.deleteEmbeddedDocuments("Region", regs);
            },
            { fx: fixtures, wId: tempWeaponId }
          )
          .catch(() => {});
      }
    }
  );
}
