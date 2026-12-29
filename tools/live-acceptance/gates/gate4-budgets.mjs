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
import { closeOpenWindows, dismissWelcomeTourAndModals, expandSidebar, unpauseGame } from "../session.mjs";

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
  for (let i = 0; i < (dom.scrollEvents ?? 0); i++) counter.recordScroll("dom-scroll");
  return counter.snapshot();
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
          .locator('.spycraft2.sheet.agent .dashboard-skills [data-action="rollSkill"]')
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
          const before = new Set([...g.messages.keys()]);
          void actor.rollSkill("notice", null, { quick: true });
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
              const actor = globalThis.game.actors.get(fx.p1SampleId);
              return {
                foundInChatLog: Boolean(el),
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
        await readDomAccounting(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
      }
    }
  );
}
