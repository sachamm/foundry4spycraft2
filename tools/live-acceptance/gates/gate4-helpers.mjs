/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Shared real-input and DOM-accounting helpers for Gate 4 interaction budgets (#834).
 *
 * Every activation is driven by real Playwright mouse/keyboard input (never synthetic
 * setTarget/update/nextTurn shortcuts). Mandatory scrolling — including inside #chat
 * .chat-log — is detected and recorded without calling scrollIntoViewIfNeeded().
 */
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { addCheck } from "../lib/report.mjs";
import { worldPointToScreen } from "../session.mjs";

export async function runGate4Check(report, only, meta, fn) {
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
      reason: `Unhandled error: ${err?.message ?? err}`,
      evidence: { stack: String(err?.stack ?? "") },
      durationMs: Date.now() - started
    });
    console.log(`  [Gate 4] ${meta.id}: fail (${err?.message ?? err})`);
    return entry;
  }
}

export async function startDomAccounting(page) {
  await page.evaluate(() => {
    if (globalThis.__sc2AcctCleanup) globalThis.__sc2AcctCleanup();
    const state = { dialogTransitions: 0, focusChanges: 0, scrollEvents: 0 };
    const onFocus = () => {
      state.focusChanges += 1;
    };
    const onScroll = () => {
      state.scrollEvents += 1;
    };
    const obs = new MutationObserver(muts => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n instanceof HTMLElement && (n.matches("dialog, .dialog, .window-app") || n.querySelector("dialog"))) {
            state.dialogTransitions += 1;
          }
        }
      }
    });
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("scroll", onScroll, true);
    obs.observe(document.body, { childList: true, subtree: true });
    globalThis.__sc2AcctState = state;
    globalThis.__sc2AcctCleanup = () => {
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("scroll", onScroll, true);
      obs.disconnect();
      delete globalThis.__sc2AcctCleanup;
    };
  });
}

export async function readDomAccounting(page) {
  return page.evaluate(() => {
    const st = globalThis.__sc2AcctState ?? { dialogTransitions: 0, focusChanges: 0, scrollEvents: 0 };
    if (globalThis.__sc2AcctCleanup) globalThis.__sc2AcctCleanup();
    delete globalThis.__sc2AcctState;
    return st;
  });
}

export function mergeDomIntoCounter(counter, dom) {
  for (let i = 0; i < (dom.dialogTransitions ?? 0); i++) counter.recordDialogTransition("dom");
  for (let i = 0; i < (dom.focusChanges ?? 0); i++) counter.recordFocusChange("dom");
  const snap = counter.snapshot();
  snap.domScrollEvents = dom.scrollEvents ?? 0;
  return snap;
}

async function locatorNeedsScroll(locator) {
  return locator.evaluate(el => {
    const r = el.getBoundingClientRect();
    let node = el.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      const canScrollY =
        (style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 2;
      if (canScrollY) {
        const sr = node.getBoundingClientRect();
        if (r.top < sr.top - 1 || r.bottom > sr.bottom + 1) return true;
      }
      node = node.parentElement;
    }
    return false;
  });
}

/**
 * Click a locator with real Playwright input and detect whether clicking requires scrolling
 * its container (including `#chat .chat-log`). Never calls `scrollIntoViewIfNeeded()`.
 */
export async function clickTracked(page, locator, counter, label, { modifiers } = {}) {
  const needsScroll = await locatorNeedsScroll(locator);
  if (needsScroll) counter.recordScroll(`mandatory-scroll:${label}`);
  await locator.click(modifiers ? { modifiers, timeout: 5000 } : { timeout: 5000 });
  counter.recordClick(label);
}

/**
 * Select an option in a `<select>` via real user input (focus + keyboard navigation),
 * checking scrollable ancestors for mandatory scroll without calling `scrollIntoViewIfNeeded()`.
 */
export async function selectTracked(page, locator, value, counter, label) {
  const needsScroll = await locatorNeedsScroll(locator);
  if (needsScroll) counter.recordScroll(`mandatory-scroll:${label}`);
  const plan = await locator.evaluate((el, targetVal) => {
    if (!(el instanceof HTMLSelectElement)) return { ok: false, reason: "Element is not a <select>." };
    const allOpts = [...el.options];
    const targetRawIdx = allOpts.findIndex(o => o.value === targetVal && !o.disabled && !o.hidden);
    if (targetRawIdx < 0) return { ok: false, reason: `Option value "${targetVal}" not found or disabled.` };
    const enabled = allOpts.filter(o => !o.disabled && !o.hidden);
    const targetPos = enabled.findIndex(o => o.value === targetVal);
    return { ok: true, targetPos, targetRawIdx, maxSteps: enabled.length };
  }, value);
  if (!plan.ok) throw new Error(`selectTracked(${label}): ${plan.reason}`);
  await locator.focus({ timeout: 5000 });
  for (let i = 0; i < plan.maxSteps + 4; i++) {
    const step = await locator.evaluate((el, targetVal) => {
      if (el.value === targetVal) return { matched: true };
      const enabled = [...el.options].filter(o => !o.disabled && !o.hidden);
      const curPos = enabled.findIndex(o => o.value === el.value);
      return { matched: false, curPos, rawIdx: el.selectedIndex };
    }, value);
    if (step.matched) break;
    const goDown = step.curPos === -1 ? plan.targetRawIdx >= step.rawIdx : plan.targetPos >= step.curPos;
    await locator.press(goDown ? "ArrowDown" : "ArrowUp", { timeout: 5000 });
    await page.waitForTimeout(40);
  }
  const actual = await locator.inputValue();
  if (actual !== value) {
    throw new Error(`selectTracked(${label}): expected value "${value}" after real keyboard input, got "${actual}".`);
  }
  counter.recordClick(label);
}

/**
 * Perform a real canvas targeting gesture on a token (hover token center on canvas + press `t`),
 * count 1 activation, and verify `game.user.targets` contains `tokenId`.
 */
export async function targetTokenOnCanvas(page, tokenId, counter, label = "canvas-target-token") {
  await page.bringToFront();
  const center = await page.evaluate(tid => {
    const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid);
    if (!tok) return null;
    return { x: tok.center.x, y: tok.center.y };
  }, tokenId);
  if (!center) return { ok: false, reason: `Token ${tokenId} not found on canvas.` };
  // Find an unobstructed screen point on `#board` so open sheets/console never cover the hovered token.
  const spot = await page.evaluate(async pt => {
    globalThis.canvas?.tokens?.activate?.();
    const view = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view;
    const r = view?.getBoundingClientRect?.() ?? { width: 1366, height: 768 };
    const candidates = [];
    for (const sy of [100, 180, 340, 500, 620, 690]) {
      for (const sx of [120, 240, 380, 520, 660, 800, 920, 1000]) {
        candidates.push({ sx, sy });
      }
    }
    let chosen = { sx: Math.round(r.width / 2), sy: Math.round(r.height / 2) };
    for (const c of candidates) {
      const el = document.elementFromPoint(c.sx, c.sy);
      if (el && (el.id === "board" || el.tagName === "CANVAS")) {
        chosen = c;
        break;
      }
    }
    const panX = pt.x + (r.width / 2 - chosen.sx);
    const panY = pt.y + (r.height / 2 - chosen.sy);
    await globalThis.canvas?.animatePan?.({ x: panX, y: panY, scale: 1, duration: 0 });
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur?.();
    }
    return chosen;
  }, center);
  await page.waitForTimeout(150);
  const screen = await worldPointToScreen(page, center.x, center.y, { pan: false });
  if (!screen) return { ok: false, reason: `Could not project token ${tokenId} to screen coordinates.` };
  // Move pointer away first so PIXI v8 always fires a fresh pointerover event on the token center
  await page.mouse.move(30, 30);
  await page.waitForTimeout(60);
  await page.mouse.move(screen.x, screen.y, { steps: 4 });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur?.();
    }
  });
  await page.keyboard.press("t");
  counter.recordKeyAction(label);
  await page.waitForTimeout(250);
  const diag = await page.evaluate(
    ({ tid, sx, sy }) => {
      const el = document.elementFromPoint(sx, sy);
      return {
        targeted: [...(globalThis.game.user?.targets ?? [])].some(t => t.id === tid),
        hoverId: globalThis.canvas?.tokens?.hover?.id ?? null,
        elTag: el?.tagName ?? null,
        elId: el?.id ?? null,
        elClass: el?.className ?? null
      };
    },
    { tid: tokenId, sx: screen.x, sy: screen.y }
  );
  if (!diag.targeted) {
    return {
      ok: false,
      reason: `Real canvas target gesture ('t' at ${Math.round(screen.x)},${Math.round(screen.y)}, spot=${spot.sx},${spot.sy}, el=${diag.elTag}#${diag.elId}, hover=${diag.hoverId}) did not target token ${tokenId}.`
    };
  }
  return { ok: true, screen };
}

/**
 * Perform a real mouse drag on a token on the canvas (from token center to destination world point),
 * count 1 real drag, and wait for the Token document's x/y to commit.
 */
export async function dragTokenOnCanvas(page, tokenId, destWorldX, destWorldY, counter, label = "canvas-drag-token") {
  await page.bringToFront();
  const start = await page.evaluate(
    async ({ tid, dx, dy }) => {
      const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid);
      if (!tok) return null;
      const midX = Math.round((tok.center.x + dx) / 2);
      const midY = Math.round((tok.center.y + dy) / 2);
      await globalThis.canvas?.animatePan?.({ x: midX, y: midY, scale: 1, duration: 0 });
      // Ensure token layer is active so canvas mouse drag moves tokens
      globalThis.canvas?.tokens?.activate?.();
      tok.control?.({ releaseOthers: true });
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur?.();
      }
      return {
        x: tok.center.x,
        y: tok.center.y,
        origX: tok.document.x,
        origY: tok.document.y,
        isOwner: Boolean(tok.isOwner),
        controlled: Boolean(tok.controlled),
        paused: Boolean(globalThis.game?.paused)
      };
    },
    { tid: tokenId, dx: destWorldX, dy: destWorldY }
  );
  if (!start) return { ok: false, reason: `Token ${tokenId} not found on canvas for drag.` };
  await page.waitForTimeout(200);
  const from = await worldPointToScreen(page, start.x, start.y, { pan: false });
  const to = await worldPointToScreen(page, destWorldX, destWorldY, { pan: false });
  if (!from || !to) return { ok: false, reason: "Could not project drag start/end to screen coordinates." };

  // Hover into token center so PIXI v8 enters hover/drag target state before pointerdown
  await page.mouse.move(Math.max(20, from.x - 40), from.y);
  await page.waitForTimeout(60);
  await page.mouse.move(from.x, from.y, { steps: 5 });
  await page.waitForTimeout(150);
  const hoverBefore = await page.evaluate(
    ({ sx, sy }) => {
      const el = document.elementFromPoint(sx, sy);
      return {
        hoverId: globalThis.canvas?.tokens?.hover?.id ?? null,
        elTag: el?.tagName ?? null,
        elId: el?.id ?? null
      };
    },
    { sx: from.x, sy: from.y }
  );
  await page.mouse.down({ button: "left" });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForTimeout(150);
  // Initiate drag inside the token's hitArea (>25px dragResistance, <50px half-width) so PIXI enters DRAG before leaving the token.
  const initX = from.x + Math.sign(to.x - from.x) * Math.min(35, Math.abs(to.x - from.x));
  const initY = from.y + Math.sign(to.y - from.y) * Math.min(35, Math.abs(to.y - from.y));
  await page.mouse.move(initX, initY, { steps: 2 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForTimeout(120);
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.waitForTimeout(180);
  await page.mouse.up({ button: "left" });
  counter.recordDrag(label);

  await page
    .waitForFunction(
      ({ tid, ox, oy }) => {
        const doc = globalThis.canvas?.scene?.tokens?.get(tid);
        return Boolean(doc && (doc.x !== ox || doc.y !== oy));
      },
      { tid: tokenId, ox: start.origX, oy: start.origY },
      { timeout: 6000 }
    )
    .catch(() => {});
  await page.waitForTimeout(300);

  const after = await page.evaluate(tid => {
    const doc = globalThis.canvas?.scene?.tokens?.get(tid);
    return doc ? { x: doc.x, y: doc.y } : null;
  }, tokenId);
  return {
    ok: Boolean(after && (after.x !== start.origX || after.y !== start.origY)),
    start,
    hoverBefore,
    after,
    from,
    to
  };
}

/**
 * Advance combat turn via the real visible GC Console Next turn button, verifying that
 * the combat lands on `expectedNextCombatantId` (exact next combatant, not just turn !== turnBefore).
 */
export async function clickRealNextTurn(gcPage, counter, combatId, turnBefore, expectedNextCombatantId, label) {
  const nextBtn = gcPage.locator('.gc-console button[data-action="nextTurn"] >> visible=true').first();
  if ((await nextBtn.count()) === 0) {
    return { ok: false, reason: "Precondition not observed: visible GC Console Next turn button missing." };
  }
  await clickTracked(gcPage, nextBtn, counter, label);
  await gcPage
    .waitForFunction(
      ({ cid, before }) =>
        globalThis.game.combats.get(cid)?.turn !== before ||
        document.querySelectorAll("dialog[open]:not(.closing)").length > 0,
      { cid: combatId, before: turnBefore },
      { timeout: 2500 }
    )
    .catch(() => {});
  const turnAfterFirst = await gcPage.evaluate(cid => globalThis.game.combats.get(cid)?.turn ?? null, combatId);
  if (turnAfterFirst === turnBefore) {
    const confirmBtn = gcPage
      .locator(
        'dialog[open]:not(.closing) footer button[data-action="ok"], dialog[open]:not(.closing) footer button[type="submit"]:not([data-action="cancel"])'
      )
      .last();
    if ((await confirmBtn.count()) > 0 && (await confirmBtn.isVisible().catch(() => false))) {
      await clickTracked(gcPage, confirmBtn, counter, `${label}-confirm`);
    } else {
      await clickTracked(gcPage, nextBtn, counter, `${label}-second`);
    }
    await gcPage
      .waitForFunction(
        ({ cid, before }) => globalThis.game.combats.get(cid)?.turn !== before,
        { cid: combatId, before: turnBefore },
        { timeout: 4000 }
      )
      .catch(() => {});
  }
  const landed = await gcPage.evaluate(cid => {
    const c = globalThis.game.combats.get(cid);
    return { turn: c?.turn ?? null, combatantId: c?.combatant?.id ?? null };
  }, combatId);
  const exactNext = !expectedNextCombatantId || landed.combatantId === expectedNextCombatantId;
  return {
    ok: landed.turn !== turnBefore && exactNext,
    reason: !exactNext
      ? `Next turn landed on combatant ${landed.combatantId} instead of expected ${expectedNextCombatantId}.`
      : landed.turn === turnBefore
        ? "Combat turn did not advance."
        : "",
    landed
  };
}

/**
 * Perform an uncounted real setup attack against `priorTargetTokId` with a non-zero situational modifier
 * (e.g. "+2") so `lastTargets` and remembered choices reflect a real prior attack before measuring a
 * fresh-target or same-target pass.
 */
export async function seedRealPriorAttack(
  page,
  { actorId, actorUuid = null, weaponId, targetTokId, situationalMod = 2, gmPage = null }
) {
  const beforeIds = await page.evaluate(() => [...globalThis.game.messages.keys()]);
  await page.evaluate(
    async ({ aid, auuid, wid, tid }) => {
      const g = globalThis.game;
      const actor = (auuid ? globalThis.fromUuidSync?.(auuid) : null) ?? g.actors.get(aid);
      const tok = globalThis.canvas?.tokens?.placeables?.find(p => p.id === tid);
      if (tok) tok.setTarget(true, { user: g.user, releaseOthers: true });
      const w = actor?.items?.get(wid);
      if (actor && w) void actor.rollAttack(w, { askContext: true });
    },
    { aid: actorId, auuid: actorUuid, wid: weaponId, tid: targetTokId }
  );
  const dlg = page.locator("dialog[open]:not(.closing)").last();
  await dlg.waitFor({ state: "visible", timeout: 5000 });
  const modInput = dlg.locator('input[name="situationalModifier"]').first();
  if ((await modInput.count()) > 0 && situationalMod !== 0) {
    await modInput.fill(String(situationalMod));
  }
  const submitBtn = dlg
    .locator(
      'footer button[data-action="ok"], footer button[data-action="roll"], footer button[type="submit"]:not([data-action="cancel"])'
    )
    .last();
  await submitBtn.click({ timeout: 5000 });
  await page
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
  await page.waitForTimeout(250);
  const postedId = await page.evaluate(prev => {
    const s = new Set(prev);
    return (
      [...globalThis.game.messages.values()]
        .reverse()
        .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "attack")?.id ?? null
    );
  }, beforeIds);
  // Release every targeted token cleanly and delete the uncounted setup attack message so
  // pendingAttackOf(acting) never falsely arms Next on the measured turn (lastTargets stays in client memory).
  await page.evaluate(() => {
    const g = globalThis.game;
    for (const t of [...(g.user?.targets ?? [])]) {
      t.setTarget?.(false, { user: g.user, releaseOthers: false });
    }
    g.user?.updateTokenTargets?.([]);
  });
  const deletePage = gmPage ?? page;
  if (postedId) {
    await deletePage
      .evaluate(async id => {
        const g = globalThis.game;
        if (g.user?.isGM) {
          await g.messages
            .get(id)
            ?.delete?.()
            .catch(() => {});
        }
      }, postedId)
      .catch(() => {});
  }
  return postedId;
}
