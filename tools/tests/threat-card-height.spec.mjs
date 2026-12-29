import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { systemCss } from "../lib/system-css.mjs";
import { serveUiModules } from "../lib/ui-test-module.mjs";

const EN_TRANSLATIONS = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));

// Real Foundry v14 sidebar card width is 292px, with default 36px button height, flexcol layout, and list/heading margins.
const foundryBaselineCss = `
  * { box-sizing: border-box; }
  body { margin: 0; }
  .flexcol { display: flex; flex-direction: column; }
  button { height: 36px; }
  ol, ul { margin: 8px 0; padding-left: 24px; }
  h4 { margin: 0.5em 0; }
  .chat-message .message-content { margin-bottom: 8px; }
`;

const LONG_ACTOR_NAME = "Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)";
const LONG_TARGET_NAME = "Lieutenant Commander Viktoria Sergeyevna Orlova — Executive Security Chief (Armored)";

function cardMarkup({ flavorExtra = "", total = 27 } = {}) {
  return `
    <ol id="chat-log" class="chat-log themed theme-light" style="width:292px;list-style:none;padding:0;margin:0">
      <li class="chat-message message flexcol sc2-card" data-message-id="m-card">
        <header class="message-header flexrow">
          <h4 class="message-sender">${LONG_ACTOR_NAME}</h4>
          <span class="message-metadata"><time class="message-timestamp">now</time></span>
          <span class="flavor-text">Attack: Tactical 9mm pistol<br><small>Point blank: +1</small>${flavorExtra}</span>
        </header>
        <div class="message-content">
          <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d20 + 7</div><div class="dice-tooltip" style="display:none">20 + 7</div><h4 class="dice-total">${total}</h4></div></div>
        </div>
      </li>
    </ol>`;
}

async function renderAttackCard(
  page,
  moduleUrl,
  {
    isGM = true,
    kind = "threat", // "ordinary" | "threat" | "error"
    shakenGrade = 0,
    targetName = LONG_TARGET_NAME,
    extraButtons = [],
    withFinish = false
  } = {}
) {
  const flavorExtra =
    kind === "threat"
      ? '<br><span class="spycraft2-threat">Threat: if it hits, a critical hit can be activated.</span>'
      : kind === "error"
        ? '<br><span class="spycraft2-error">Error: if it misses, the other side can make it a critical miss.</span>'
        : "";
  const naturalDie = kind === "threat" ? 20 : kind === "error" ? 1 : 14;
  const total = naturalDie + 7;

  await page.setContent(
    `<style>${foundryBaselineCss}${systemCss()}</style><body class="theme-dark"><div id="interface" class="themed theme-dark">${cardMarkup({ flavorExtra, total })}</div></body>`
  );

  return page.evaluate(
    async ({ urls, en, isGM, kind, naturalDie, total, shakenGrade, targetName, extraButtons, withFinish }) => {
      const lookup = key =>
        String(key)
          .split(".")
          .reduce((obj, part) => (obj && typeof obj === "object" ? obj[part] : undefined), en);
      const attacker = {
        id: "a1",
        uuid: "Actor.a1",
        name: "Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)",
        type: "agent",
        isOwner: true,
        visible: true,
        flags: {},
        system: {
          actionDice: { value: 4, die: 4 },
          coreClassIds: ["soldier"],
          conditions: {},
          conditionContext: shakenGrade > 0 ? { shakenGrade } : {}
        }
      };
      const donor = {
        id: "a2",
        uuid: "Actor.a2",
        name: "Pointman Ally",
        type: "agent",
        isOwner: true,
        visible: true,
        system: { coreClassIds: ["pointman"] }
      };
      const target = {
        id: "target1",
        uuid: "Actor.target1",
        name: targetName,
        type: "npc",
        isOwner: isGM,
        visible: true,
        hasPlayerOwner: false,
        system: { defense: { total: 14, dexterity: 2, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
      };
      const attackerTokenDoc = {
        id: "tok0",
        uuid: "Scene.s1.Token.tok0",
        name: attacker.name,
        hidden: false,
        displayName: 50,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        actor: attacker,
        object: {
          id: "tok0",
          name: attacker.name,
          visible: true,
          center: { x: 50, y: 50 },
          bounds: { x: 0, y: 0, width: 100, height: 100 },
          document: { id: "tok0", name: attacker.name, displayName: 50, x: 0, y: 0, width: 1, height: 1 },
          actor: attacker
        }
      };
      const targetTokenDoc = {
        id: "tok1",
        uuid: "Scene.s1.Token.tok1",
        name: targetName,
        hidden: false,
        displayName: 50,
        x: 200,
        y: 0,
        width: 1,
        height: 1,
        actor: target,
        object: {
          id: "tok1",
          name: targetName,
          visible: true,
          center: { x: 250, y: 50 },
          bounds: { x: 200, y: 0, width: 100, height: 100 },
          document: { id: "tok1", name: targetName, displayName: 50, x: 200, y: 0, width: 1, height: 1 },
          actor: target
        }
      };
      const tokenMap = new Map([
        [attackerTokenDoc.id, attackerTokenDoc],
        [targetTokenDoc.id, targetTokenDoc]
      ]);
      window.canvas = {
        ready: true,
        grid: { size: 100, distance: 5 },
        walls: { placeables: [] },
        scene: {
          id: "s1",
          tokenVision: false,
          grid: { size: 100, distance: 5 },
          walls: [],
          tokens: tokenMap
        }
      };
      const actors = [attacker, donor, target];
      window.game = {
        user: { id: isGM ? "gc1" : "p1", isGM },
        users: [{ id: "gc1", isGM: true, active: true }],
        i18n: {
          lang: "en",
          has: key => typeof lookup(key) === "string",
          localize: key => (typeof lookup(key) === "string" ? lookup(key) : key)
        },
        settings: { get: () => false },
        scenes: { get: () => null },
        messages: [],
        actors: Object.assign(actors, { get: id => actors.find(a => a.id === id) ?? null })
      };
      window.fromUuidSync = uuid => actors.find(a => a.uuid === uuid) ?? null;
      const message = {
        id: "m-card",
        uuid: "ChatMessage.m-card",
        isAuthor: true,
        blind: false,
        isContentVisible: true,
        speaker: { actor: "a1", scene: "s1", token: "tok0" },
        rolls: [{ total }],
        flags: {
          spycraft2: {
            checkKind: "attack",
            rawTotal: total,
            effectiveTotal: total,
            naturalDie,
            threat: kind === "threat" ? 19 : 20,
            error: 1,
            actorUuid: "Actor.a1",
            ...(withFinish ? { successConfirmed: true } : {}),
            attackContext: {
              attacker: { tokenUuid: "Scene.s1.Token.tok0" },
              targetActorUuid: "Actor.target1",
              target: { tokenUuid: "Scene.s1.Token.tok1" },
              coverOverride: "none",
              ranged: true,
              environment: { regionCover: 0 }
            },
            modifiers: [
              { id: "pb", label: "Point blank", value: 1, source: "map" },
              { id: "flank", label: "Flanking", value: 2, source: "map" },
              { id: "range", label: "Range", value: -2, source: "map" },
              { id: "prone", label: "Prone", value: -2, source: "condition" },
              { id: "aim", label: "Aim", value: 2, source: "action" }
            ]
          }
        }
      };
      const html = document.querySelector(".chat-message");
      await import(urls.rolls);
      const dmg = await import(urls.damage);
      dmg.clearInlineCoverPicks();
      (await import(urls.controls)).renderCheckControls(message, html);
      if (extraButtons.length) {
        const row = html.querySelector(".roll-controls");
        if (row) {
          for (const [index, text] of extraButtons.entries()) {
            const extra = document.createElement("button");
            extra.type = "button";
            extra.dataset.rollControl = `customPluginControl${index}`;
            extra.textContent = text;
            row.append(extra);
          }
        }
      }
      (await import(urls.compact)).compactChatCard(message, html);
      const cardRect = html.getBoundingClientRect();
      const parts = [
        ".message-header",
        ".dice-roll",
        ".sc2-result-guide",
        ".sc2-modifier-strip",
        ".sc2-leading-controls",
        ".sc2-card-details",
        ".roll-controls:not(.sc2-leading-controls)"
      ].map(sel => {
        const el = html.querySelector(sel);
        return { sel, height: el ? Math.round(el.getBoundingClientRect().height * 10) / 10 : 0 };
      });
      return {
        width: Math.round(cardRect.width * 10) / 10,
        height: Math.round(cardRect.height * 10) / 10,
        parts
      };
    },
    {
      urls: {
        rolls: moduleUrl("module/rolls/index.mjs"),
        damage: moduleUrl("module/apps/damage-application.mjs"),
        controls: moduleUrl("module/apps/chat-controls.mjs"),
        compact: moduleUrl("module/rolls/chat-compact.mjs")
      },
      en: EN_TRANSLATIONS,
      isGM,
      kind,
      naturalDie,
      total,
      shakenGrade,
      targetName,
      extraButtons,
      withFinish
    }
  );
}

async function assertCardGeometry(page, label, { maxHeight = 230 } = {}) {
  const cardBox = await page.locator(".chat-message").boundingBox();
  expect(cardBox.width, `${label} width`).toBeLessThanOrEqual(292.5);
  if (Number.isFinite(maxHeight)) expect(cardBox.height, `${label} height`).toBeLessThanOrEqual(maxHeight);

  const issues = await page.locator(".chat-message :is(button, select):visible").evaluateAll((controls, cardRight) => {
    const cardRect = controls[0]?.closest(".chat-message")?.getBoundingClientRect() ?? { left: 0, right: cardRight };
    const out = [];
    const rects = controls.map(el => ({ el, rect: el.getBoundingClientRect() }));
    for (const { el, rect } of rects) {
      if (el.tagName === "BUTTON" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
        out.push({
          kind: "clipped",
          text: el.textContent?.trim(),
          scroll: el.scrollWidth,
          client: el.clientWidth
        });
      }
      if (rect.right > cardRect.right + 0.5 || rect.left < cardRect.left - 0.5) {
        out.push({
          kind: "edge-overflow",
          text: el.textContent?.trim(),
          left: rect.left,
          right: rect.right,
          cardLeft: cardRect.left,
          cardRight: cardRect.right
        });
      }
      if (rect.height < 27.5) {
        out.push({ kind: "short", text: el.textContent?.trim(), height: rect.height });
      }
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].rect;
        const b = rects[j].rect;
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapX > 1 && overlapY > 1) {
          out.push({
            kind: "overlap",
            a: rects[i].el.textContent?.trim(),
            b: rects[j].el.textContent?.trim(),
            overlapX,
            overlapY
          });
        }
      }
    }
    return out;
  }, cardBox.x + cardBox.width);
  expect(issues, `${label} button/select geometry`).toEqual([]);
}

test("threat and error attack cards stay <= 230px at 292px for GC and rolling player with long names, both dice sources, inline Cover, and Shaken surcharge", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);

  const scenarios = [
    { label: "threat GC", isGM: true, kind: "threat", shakenGrade: 0 },
    { label: "threat player", isGM: false, kind: "threat", shakenGrade: 0 },
    { label: "threat GC Shaken II", isGM: true, kind: "threat", shakenGrade: 2 },
    { label: "threat player Shaken II", isGM: false, kind: "threat", shakenGrade: 2 },
    { label: "error GC", isGM: true, kind: "error", shakenGrade: 0 },
    { label: "error player", isGM: false, kind: "error", shakenGrade: 0 },
    {
      label: "threat GC unexpected button",
      isGM: true,
      kind: "threat",
      shakenGrade: 0,
      extraButtons: ["Note"]
    }
  ];

  for (const s of scenarios) {
    await renderAttackCard(page, moduleUrl, s);

    await assertCardGeometry(page, s.label);

    // Confirm control stays visible outside Details with its full accessible name and reason.
    const confirmBtn = page.locator('button[data-roll-control="confirmControl"]');
    await expect(confirmBtn, `${s.label} confirm visible`).toBeVisible();
    await expect(page.locator('.sc2-card-details button[data-roll-control="confirmControl"]')).toHaveCount(0);
    if (s.isGM) {
      await expect(confirmBtn, `${s.label} confirm accessible name`).toHaveAccessibleName("Confirm result");
    } else {
      await expect(confirmBtn, `${s.label} confirm visible text`).toHaveText("Awaits GC");
      await expect(confirmBtn, `${s.label} confirm aria-disabled`).toHaveAttribute("aria-disabled", "true");
      expect(
        await confirmBtn.evaluate(el => el.hasAttribute("disabled")),
        `${s.label} confirm has no native disabled attribute`
      ).toBe(false);
      await confirmBtn.focus();
      await expect(confirmBtn, `${s.label} confirm receives keyboard focus`).toBeFocused();
      // Clicking or pressing Enter/Space on the aria-disabled button must never invoke a confirm handler.
      const fired = await confirmBtn.evaluate(el => {
        let count = 0;
        const onClick = () => count++;
        el.addEventListener("click", onClick);
        el.click();
        el.removeEventListener("click", onClick);
        return count;
      });
      expect(fired, `${s.label} aria-disabled confirm blocks click`).toBe(0);
      await expect(confirmBtn, `${s.label} confirm accessible reason`).toHaveAccessibleName(
        /Waits for the GC to confirm.*settled by the GC/
      );
      await expect(confirmBtn, `${s.label} confirm tooltip reason`).toHaveAttribute(
        "data-tooltip",
        /Waits for the GC to confirm.*settled by the GC/
      );
    }

    // Compacted spend/teammate buttons keep clear glossary labels and full accessible names.
    const quickBoost = page.locator('button[data-roll-control="quickBoostControl"]');
    if ((await quickBoost.count()) > 0) {
      if (s.shakenGrade === 2) {
        await expect(quickBoost, `${s.label} Shaken visible label names dice`).toHaveText("2 dice, Shaken II");
      }
      const expected = s.shakenGrade === 2 ? "Spend 2 action dice (+2d4), Shaken II +1" : "Spend 1 action die (+2d4)";
      await expect(quickBoost, `${s.label} quickBoost accessible name`).toHaveAccessibleName(expected);
      await expect(quickBoost, `${s.label} quickBoost tooltip`).toHaveAttribute("data-tooltip", expected);
    }
    const generous = page.locator('button[data-roll-control="generousControl"]');
    if ((await generous.count()) > 0) {
      await expect(generous, `${s.label} generous accessible name`).toHaveAccessibleName("Generous teammate die");
      await expect(generous, `${s.label} generous tooltip`).toHaveAttribute("data-tooltip", "Generous teammate die");
    }
  }
});

test("rows with several unrelated buttons wrap inside the 292px card without passing the right edge", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  await renderAttackCard(page, moduleUrl, {
    isGM: true,
    kind: "threat",
    shakenGrade: 0,
    extraButtons: ["Third-party inspection action", "Another long external control", "External macro button"]
  });
  await assertCardGeometry(page, "unrelated buttons row", { maxHeight: Infinity });
  const rowYs = await page
    .locator(".roll-controls.sc2-spend-close-row button")
    .evaluateAll(btns => [...new Set(btns.map(b => Math.round(b.getBoundingClientRect().y)))]);
  expect(rowYs.length).toBeGreaterThan(1);
});

test("name shortening preserves whole emoji and wide Unicode characters without splitting surrogate pairs", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  const emojiTarget = "Agent 12345678🕵️‍♂️ Operative";
  await renderAttackCard(page, moduleUrl, {
    isGM: false,
    kind: "threat",
    shakenGrade: 0,
    targetName: emojiTarget
  });
  await assertCardGeometry(page, "emoji target player");
  const chip = page.locator(".sc2-card-target-chip");
  const resolveBtn = page.locator('button[data-roll-control="attackResolutionControl"]').first();
  const chipText = await chip.textContent();
  const resolveText = await resolveBtn.textContent();
  expect(chipText).toMatch(/…$/);
  expect(resolveText).toMatch(/…$/);
  expect(chipText).toContain("🕵️‍♂️");
  expect(resolveText).toContain("🕵️‍♂️");
  expect(chipText.isWellFormed()).toBe(true);
  expect(resolveText.isWellFormed()).toBe(true);
  await expect(chip).toHaveAttribute("aria-label", `Locate ${emojiTarget} on the map`);
  expect(await resolveBtn.getAttribute("aria-label")).toContain(`Resolve against ${emojiTarget}`);
});

test("ordinary attack card layout is unchanged at 292px", async ({ page }) => {
  const moduleUrl = await serveUiModules(page);
  await renderAttackCard(page, moduleUrl, {
    isGM: true,
    kind: "ordinary",
    shakenGrade: 0,
    targetName: "Patrol",
    withFinish: true
  });
  await assertCardGeometry(page, "ordinary GC");
  await expect(page.locator('button[data-roll-control="quickBoostControl"]')).toHaveText("1 die (+2d4)");
  await expect(page.locator('button[data-roll-control="generousControl"]')).toHaveText("Teammate die");
  await expect(page.locator('button[data-roll-control="finishControl"]')).toHaveText("Narrate");
  await expect(page.locator(".sc2-card-mark")).toHaveCount(0);
});
