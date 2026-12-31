import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { systemCss } from "../lib/system-css.mjs";
import { serveUiModules, uiModuleUrl } from "../lib/ui-test-module.mjs";

const EN_TRANSLATIONS = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));

// A pending attack card as Foundry v14 renders it, before the system's hooks run.
const card = `
  <ol id="chat-log" style="width:300px;list-style:none;padding:0">
  <li class="chat-message message flexcol sc2-card" data-message-id="m1">
    <header class="message-header flexrow">
      <h4 class="message-sender">Luka Petrov — Soldier 1 (Close protection)</h4>
      <span class="message-metadata"><time class="message-timestamp">1m ago</time></span>
      <span class="flavor-text">Attack: Stun gun, melee<br><small>Point blank: +1</small><br>Error range 1; threat range 18–20.</span>
    </header>
    <div class="message-content">
      <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d20 + 6</div><h4 class="dice-total">21</h4></div></div>
    </div>
    <div class="spycraft2 roll-controls"><button type="button" class="sc2-primary-action">Resolve vs Defense 11: hit</button></div>
  </li></ol>`;

async function render(
  page,
  { codename = "", flavorExtra = "", actorData = null, isAuthor = true, checkData = {} } = {}
) {
  const html = card.replace("threat range 18–20.</span>", `threat range 18–20.${flavorExtra}</span>`);
  await page.setContent(`<style>${systemCss()}</style><div class="theme-light">${html}</div>`);
  await page.evaluate(
    async ({ guidance, compact, codename, actorData, isAuthor, checkData }) => {
      window.game = {
        scenes: { get: () => null },
        actors: { get: id => (id === "a1" ? (actorData ?? { system: { codename } }) : null) }
      };
      const message = {
        isAuthor,
        speaker: { actor: "a1" },
        flags: { spycraft2: { checkKind: "attack", rawTotal: 21, actorUuid: "Actor.a1", ...checkData } }
      };
      const html = document.querySelector(".chat-message");
      (await import(guidance)).renderCheckGuidance(message, message.flags.spycraft2, html, { isGM: false });
      const { compactChatCard } = await import(compact);
      compactChatCard(message, html);
      compactChatCard(message, html);
    },
    {
      guidance: uiModuleUrl("module/rolls/chat-guidance.mjs"),
      compact: uiModuleUrl("module/rolls/chat-compact.mjs"),
      codename,
      actorData,
      isAuthor,
      checkData
    }
  );
}

test("an attack card shows a short name and one header line, with the notes and guide behind Details", async ({
  page
}) => {
  await render(page);
  const sender = page.locator(".message-sender");
  await expect(sender).toHaveText("Luka Petrov");
  await expect(sender).toHaveAttribute("data-tooltip", "Luka Petrov — Soldier 1 (Close protection)");
  await expect(page.locator(".flavor-text")).toHaveText("Attack: Stun gun, melee");
  await expect(page.locator(".sc2-guide-title")).toHaveText(/Pending/);
  await expect(page.locator(".sc2-result-guide")).not.toContainText("Spend any action dice first");
  await expect(page.getByRole("img", { name: /Spend any action dice first/ })).toHaveAttribute("tabindex", "0");
  const hint = await page.getByRole("img", { name: /Spend any action dice first/ }).boundingBox();
  expect(Math.min(hint.width, hint.height)).toBeGreaterThanOrEqual(28);
  await expect(page.locator(".sc2-resolution-guide")).toHaveCount(0);
  await expect(page.locator(".message-content > .sc2-leading-controls button")).toHaveText(
    "Resolve vs Defense 11: hit"
  );
  const details = page.locator(".sc2-card-details");
  await expect(details).toHaveCount(1);
  await expect(details.locator(".sc2-card-notes p")).toHaveText([
    "Point blank: +1",
    "Error range 1; threat range 18–20."
  ]);
  await expect(details.getByText("Point blank: +1")).toBeHidden();
  await details.locator("summary").click();
  await expect(details.getByText("Point blank: +1")).toBeVisible();
  await expect(details.getByText("System:")).toBeVisible();
});

test("a boosted secret roll keeps its total from players and shows it to the GC", async ({ page }) => {
  const draw = async isGM => {
    await page.setContent(
      `<style>${systemCss()}</style><div class="theme-light">${card.replace('<h4 class="dice-total">21</h4>', '<h4 class="dice-total">' + (isGM ? "8" : "?") + "</h4>")}</div>`
    );
    await page.evaluate(
      async ({ compact, isGM }) => {
        window.game = { user: { isGM }, scenes: { get: () => null }, actors: { get: () => null } };
        const message = {
          blind: true,
          isAuthor: !isGM,
          speaker: { actor: "a1" },
          rolls: [{ total: 8 }],
          flags: { spycraft2: { checkKind: "skill", rawTotal: 8, effectiveTotal: 9, actorUuid: "Actor.a1" } }
        };
        (await import(compact)).compactChatCard(message, document.querySelector(".chat-message"));
      },
      { compact: uiModuleUrl("module/rolls/chat-compact.mjs"), isGM }
    );
  };
  await draw(false);
  await expect(page.locator(".dice-total")).toHaveText("?");
  await expect(page.locator(".sc2-rolled-total")).toHaveCount(0);
  await draw(true);
  await expect(page.locator(".dice-total")).toHaveText("9 (rolled 8)");
});

// A whispered roll that is not blind, as Foundry v14 draws it for a viewer who may not see its content: the author's
// name, the private-roll line, "???" and "?". The render hooks still run for that viewer.
const privateCard = `
  <ol id="chat-log" style="width:300px;list-style:none;padding:0">
  <li class="chat-message message flexcol sc2-card" data-message-id="m1">
    <header class="message-header flexrow">
      <h4 class="message-sender">Gamemaster</h4>
      <span class="message-metadata"><time class="message-timestamp">1m ago</time></span>
      <span class="flavor-text">Gamemaster privately rolled some dice</span>
    </header>
    <div class="message-content">
      <div class="dice-roll"><div class="dice-result"><div class="dice-formula">???</div><h4 class="dice-total">?</h4></div></div>
    </div>
  </li></ol>`;

// The system's passes over a damage card in the order the hooks run them: buttons and notes, the short card, then
// what cover let through.
async function drawPrivateDamageCard(page, viewer, { whisper = ["gc"], blind = false } = {}) {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(`<style>${systemCss()}</style><div class="theme-light">${privateCard}</div>`);
  await page.evaluate(
    async ({ urls, viewer, whisper, blind }) => {
      const actor = { type: "npc", uuid: "Actor.a1", name: "Guard", isOwner: viewer.isGM, flags: {}, system: {} };
      window.game = {
        user: viewer,
        i18n: { lang: "en" },
        settings: { get: () => false },
        scenes: { get: () => null },
        actors: { get: () => null }
      };
      window.fromUuidSync = uuid => (uuid === "Actor.a1" ? actor : null);
      const message = {
        id: "m1",
        uuid: "ChatMessage.m1",
        blind,
        whisper,
        isAuthor: false,
        visible: true,
        // Foundry's own answer for this viewer (ChatMessage#isContentVisible).
        isContentVisible: whisper.includes(viewer.id),
        speaker: { actor: "a1" },
        rolls: [{ total: 18 }],
        flags: {
          spycraft2: {
            checkKind: "damage",
            actorUuid: "Actor.a1",
            baseFlavor: "Damage: Stun gun",
            // Posted in another language, so the notes are drawn again for this viewer.
            lang: "fr",
            rawTotal: 18,
            effectiveTotal: 23,
            sourceAttack: { uuid: "ChatMessage.attack" },
            damageAppliedBy: { one: { name: "Agent", summary: "23 lethal damage applied to Agent" } }
          }
        }
      };
      const html = document.querySelector(".chat-message");
      await import(urls.rolls);
      (await import(urls.controls)).renderCheckControls(message, html);
      (await import(urls.compact)).compactChatCard(message, html);
      (await import(urls.results)).renderAfterCover(message, html, () => ({ settled: true, amount: 9 }));
    },
    {
      urls: {
        rolls: moduleUrl("module/rolls/index.mjs"),
        controls: moduleUrl("module/apps/chat-controls.mjs"),
        compact: moduleUrl("module/rolls/chat-compact.mjs"),
        results: moduleUrl("module/rolls/damage-results.mjs")
      },
      viewer,
      whisper,
      blind
    }
  );
}

test("a whispered roll that is not blind keeps its total, check name and damage lines from a player outside the whisper", async ({
  page
}) => {
  await drawPrivateDamageCard(page, { id: "p2", isGM: false });
  await expect(page.locator(".dice-total")).toHaveText("?");
  await expect(page.locator(".flavor-text")).toHaveText("Gamemaster privately rolled some dice");
  await expect(page.locator(".sc2-damage-results")).toHaveCount(0);
  await expect(page.locator(".sc2-after-cover")).toHaveCount(0);
  await expect(page.locator(".chat-message")).not.toContainText(/23|18|Stun gun|Agent|after cover/);
  await expect(page.locator(".chat-message button")).toHaveCount(0);
});

test("a blind damage roll keeps the same lines from a player", async ({ page }) => {
  await drawPrivateDamageCard(page, { id: "p2", isGM: false }, { blind: true });
  await expect(page.locator(".dice-total")).toHaveText("?");
  await expect(page.locator(".flavor-text")).toHaveText("Gamemaster privately rolled some dice");
  await expect(page.locator(".sc2-damage-results")).toHaveCount(0);
});

test("a GC follows Foundry's drawing: the numbers on a GC-only roll, the private line on a self roll the GC is not sent", async ({
  page
}) => {
  await drawPrivateDamageCard(page, { id: "gc", isGM: true });
  await expect(page.locator(".dice-total")).toContainText("23 (rolled 18)");
  await expect(page.locator(".dice-total .sc2-after-cover")).toHaveText("→ 9 after cover");
  await expect(page.locator(".sc2-damage-results strong")).toHaveText("23 lethal damage applied to Agent");
  await drawPrivateDamageCard(page, { id: "gc", isGM: true }, { whisper: ["p1"] });
  await expect(page.locator(".dice-total")).toHaveText("?");
  await expect(page.locator(".flavor-text")).toHaveText("Gamemaster privately rolled some dice");
  await expect(page.locator(".sc2-damage-results")).toHaveCount(0);
});

test("damage labels identify the rolled amount before defenses and critical outcomes have one heading", async ({
  page
}) => {
  await render(page, { checkData: { checkKind: "damage", rawTotal: 12 } });
  await expect(page.locator(".dice-total")).toContainText("rolled before defenses");
  await render(page, { checkData: { checkKind: "attack", rawTotal: 21, criticalSuccess: true } });
  await expect(page.locator(".sc2-guide-title")).toContainText("Critical hit");
  await expect(page.locator(".sc2-card-mark")).toHaveCount(0);
});

test("an applied damage summary precedes the rolled amount and retains each target's separate result", async ({
  page
}) => {
  const checkData = {
    checkKind: "damage",
    rawTotal: 12,
    damageAppliedBy: {
      one: {
        name: "Guard",
        summary: "7 lethal damage applied to Guard (12 before defenses)",
        report: ["Guard takes 7 damage."]
      },
      two: { name: "Agent", summary: "1 subdual bruising damage applied to Agent (12 lethal damage stopped by DR)" }
    }
  };
  await render(page, { checkData });
  await page.evaluate(
    async ({ url, check }) => {
      (await import(url)).renderDamageResults(check, document.querySelector(".chat-message"));
    },
    { url: uiModuleUrl("module/rolls/damage-results.mjs"), check: checkData }
  );
  const summaries = page.locator(".sc2-damage-results strong");
  await expect(summaries).toHaveText([checkData.damageAppliedBy.one.summary, checkData.damageAppliedBy.two.summary]);
  expect((await summaries.first().boundingBox()).y).toBeLessThan((await page.locator(".dice-total").boundingBox()).y);
  await expect(page.locator(".dice-total")).toContainText("rolled before defenses");
});

test("teammates see the settled outcome and the hand-set map comparison outside Details", async ({ page }) => {
  await render(page, {
    isAuthor: false,
    checkData: {
      successConfirmed: true,
      attackResolution: {
        hit: true,
        byHand: { userName: "GC", cover: true, coverLabel: "One-half", mapCoverLabel: "None" }
      }
    }
  });
  await expect(page.locator(".sc2-guide-title")).toHaveText(/Hit/);
  await expect(page.locator(".sc2-by-hand-note")).toBeVisible();
  await expect(page.locator(".sc2-by-hand-note")).toContainText("Cover chosen: One-half; map showed None.");
  await expect(page.locator(".sc2-card-details")).not.toHaveAttribute("open", "");
});

test("an attack card shows its net modifier and only a public checked Defense", async ({ page }) => {
  await render(page, { checkData: { naturalDie: 15, attackResolution: { hit: true, defense: 14 } } });
  await expect(page.locator(".sc2-attack-comparison")).toHaveText("Attack modifier +6 · Defense 14");
  await render(page, {
    checkData: { naturalDie: 15, attackResolution: { hit: true, defense: 14, defenseHidden: true } }
  });
  await expect(page.locator(".sc2-attack-comparison")).toHaveText("Attack modifier +6");
});

test("a standard NPC without treacherous has no unusable attack threat stamp", async ({ page }) => {
  await render(page, {
    actorData: {
      type: "npc",
      isOwner: true,
      system: { npcType: "standard", npcProfile: { enabled: true, qualities: [] } }
    },
    flavorExtra: '<br><span class="spycraft2-threat">Threat: if it hits, a critical hit can be activated.</span>'
  });
  await expect(page.locator(".sc2-card-mark")).toHaveCount(0);
  await expect(page.locator(".sc2-card-notes")).toContainText("Threat:");
});

test("the header uses the code name when the agent has one", async ({ page }) => {
  await render(page, { codename: "Rook" });
  await expect(page.locator(".message-sender")).toHaveText("Rook");
});

test("an error stays on the header line as a short stamp, with Details closed", async ({ page }) => {
  await render(page, { flavorExtra: '<br>Missed.<br><span class="spycraft2-error">Error.</span>' });
  await expect(page.locator(".flavor-text .sc2-card-mark")).toHaveText("Error");
  await expect(page.locator(".flavor-text .sc2-card-mark")).toHaveClass(/spycraft2-error/);
  await expect(page.locator(".sc2-card-details")).not.toHaveAttribute("open", "");
});

test("a conditional error explanation stays behind Details instead of becoming a sentence-long stamp", async ({
  page
}) => {
  await render(page, {
    flavorExtra:
      '<br><span class="spycraft2-error">Error: if it misses, the other side can make it a critical miss.</span>'
  });
  await expect(page.locator(".sc2-card-mark")).toHaveText("Error");
  await expect(page.locator(".sc2-card-mark")).toHaveAttribute("tabindex", "0");
  await page.locator(".sc2-card-mark").focus();
  await expect(page.locator(".sc2-card-mark")).toBeFocused();
  await expect(page.locator(".sc2-card-mark")).toHaveAccessibleName(/Error.*error range/);
  await expect(page.locator(".sc2-card-details")).not.toHaveAttribute("open", "");
  await expect(page.locator(".sc2-card-notes")).toContainText("if it misses");
});

test("W3.2(c): compact card stays <= 230px on a 292px sidebar with target chip, long name, two dice sources, Narrate, real inline cover, and 1-row capped modifier pills", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  // Real Foundry v14 sidebar card width is 292px, with default 36px button height and flexcol layout.
  const foundryBaselineCss = `*{box-sizing:border-box}body{margin:0}.flexcol{display:flex;flex-direction:column}button{height:36px}.message-header button{width:100%}.chat-message .message-content{margin-bottom:8px}`;
  const denseCard = `
    <ol id="chat-log" class="chat-log themed theme-light" style="width:292px;list-style:none;padding:0;margin:0">
      <li class="chat-message message flexcol sc2-card" data-message-id="m-dense">
        <header class="message-header flexrow">
          <h4 class="message-sender">Dr. Konstantin Alexandrovich Volkov — Senior Field Operations Director (Close protection)</h4>
          <span class="message-metadata"><time class="message-timestamp">12 minutes ago</time></span>
          <span class="flavor-text">Attack: Tactical 9mm pistol<br><small>Point blank: +1</small></span>
        </header>
        <div class="message-content">
          <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d20 + 7</div><div class="dice-tooltip" style="display:none">14 + 7</div><h4 class="dice-total">21</h4></div></div>
        </div>
      </li>
    </ol>`;
  const resetPage = () =>
    page.setContent(
      `<style>${foundryBaselineCss}${systemCss()}</style><body class="theme-dark"><div id="interface" class="themed theme-dark">${denseCard}</div></body>`
    );
  await resetPage();
  const renderDenseCard = async ({
    targetUuid = "Actor.target1",
    isGM = true,
    coverStatus = "known",
    regionCover = 0,
    withModifiers = true,
    withFinish = false
  } = {}) =>
    page.evaluate(
      async ({ urls, en, targetUuid, isGM, coverStatus, regionCover, withModifiers, withFinish }) => {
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
            conditionContext: {}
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
          name: "West Warehouse Watch",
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
          name: "West Warehouse Watch",
          hidden: false,
          displayName: 50,
          x: 200,
          y: 0,
          width: 1,
          height: 1,
          actor: target,
          object: {
            id: "tok1",
            name: "West Warehouse Watch",
            visible: true,
            center: { x: 250, y: 50 },
            bounds: { x: 200, y: 0, width: 100, height: 100 },
            document: { id: "tok1", name: "West Warehouse Watch", displayName: 50, x: 200, y: 0, width: 1, height: 1 },
            actor: target
          }
        };
        const tokenDocs = [attackerTokenDoc, targetTokenDoc];
        const tokenMap = new Map(tokenDocs.map(t => [t.id, t]));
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
          id: "m-dense",
          uuid: "ChatMessage.m-dense",
          isAuthor: true,
          blind: false,
          isContentVisible: true,
          speaker: { actor: "a1", scene: "s1", token: "tok0" },
          rolls: [{ total: 21 }],
          flags: {
            spycraft2: {
              checkKind: "attack",
              rawTotal: 21,
              effectiveTotal: 21,
              naturalDie: 14,
              actorUuid: "Actor.a1",
              ...(withFinish ? { successConfirmed: true } : {}),
              attackContext: {
                ...(targetUuid
                  ? {
                      attacker: { tokenUuid: "Scene.s1.Token.tok0" },
                      targetActorUuid: targetUuid,
                      target: { tokenUuid: "Scene.s1.Token.tok1" }
                    }
                  : {}),
                ...(targetUuid && coverStatus !== "unknown" && regionCover === 0 ? { coverOverride: "none" } : {}),
                ranged: true,
                environment: { regionCover },
                ...(coverStatus === "unknown" ? { geometry: { cover: { status: "unknown" } } } : {})
              },
              ...(withModifiers
                ? {
                    modifiers: [
                      { id: "pb", label: "Point blank", value: 1, source: "map" },
                      { id: "flank", label: "Flanking", value: 2, source: "map" },
                      { id: "range", label: "Range", value: -2, source: "map" },
                      { id: "prone", label: "Prone", value: -2, source: "condition" },
                      { id: "aim", label: "Aim", value: 2, source: "action" }
                    ]
                  }
                : {})
            }
          }
        };
        const html = document.querySelector(".chat-message");
        await import(urls.rolls);
        const dmg = await import(urls.damage);
        dmg.clearInlineCoverPicks();
        (await import(urls.controls)).renderCheckControls(message, html);
        (await import(urls.compact)).compactChatCard(message, html);
        return { flags: JSON.parse(JSON.stringify(message.flags.spycraft2)) };
      },
      {
        urls: {
          rolls: moduleUrl("module/rolls/index.mjs"),
          damage: moduleUrl("module/apps/damage-application.mjs"),
          controls: moduleUrl("module/apps/chat-controls.mjs"),
          compact: moduleUrl("module/rolls/chat-compact.mjs")
        },
        en: EN_TRANSLATIONS,
        targetUuid,
        isGM,
        coverStatus,
        regionCover,
        withModifiers,
        withFinish
      }
    );

  // Helper: assert no visible button on the card has clipped text (scrollWidth <= clientWidth) and every button >= 28px tall
  const assertButtonsReadable = async () => {
    const issues = await page.locator(".chat-message button:visible").evaluateAll(buttons =>
      buttons.flatMap(btn => {
        const rect = btn.getBoundingClientRect();
        const out = [];
        if (btn.clientWidth > 0 && btn.scrollWidth > btn.clientWidth + 1)
          out.push({
            kind: "clipped",
            text: btn.textContent?.trim(),
            scroll: btn.scrollWidth,
            client: btn.clientWidth
          });
        if (rect.height < 27.5) out.push({ kind: "short", text: btn.textContent?.trim(), height: rect.height });
        return out;
      })
    );
    expect(issues).toEqual([]);
  };

  // 1) Declared-target GC card at 292px with a long header chip, inline Cover, one-line Resolve,
  //    two dice sources + Narrate and finish on one row, and 1-row capped modifier pills
  await renderDenseCard({
    targetUuid: "Actor.target1",
    isGM: true,
    coverStatus: "known",
    regionCover: 0,
    withModifiers: true,
    withFinish: true
  });

  const cardBox = await page.locator(".chat-message").boundingBox();
  expect(cardBox.width).toBeLessThanOrEqual(292.5);
  expect(cardBox.height).toBeLessThanOrEqual(230);
  await assertButtonsReadable();

  // Header target chip rendered from live canvas token
  const targetChip = page.locator(".sc2-card-target-chip");
  await expect(targetChip).toBeVisible();
  await expect(targetChip).toHaveAttribute("aria-label", /West Warehouse Watch/);
  const time = await page.locator(".message-timestamp").boundingBox();
  const chip = await targetChip.boundingBox();
  expect(time.y).toBeLessThan(chip.y + chip.height);
  expect(time.y + time.height).toBeGreaterThan(chip.y);

  // Real inline Cover picker rendered by attackResolutionControl + chat-controls
  const coverSelect = page.locator("select.sc2-inline-cover");
  await expect(coverSelect).toBeVisible();
  await expect(coverSelect).toHaveAttribute("aria-label", "Cover");
  await expect(coverSelect).toHaveValue("0");

  // 1-row capped 13px provenance pills + "+N more" expands Details
  const strip = page.locator(".sc2-modifier-strip");
  await expect(strip).toBeVisible();
  const stripBox = await strip.boundingBox();
  expect(stripBox.height).toBeLessThanOrEqual(32);
  const pillFont = await page
    .locator(".sc2-modifier-pill")
    .first()
    .evaluate(el => getComputedStyle(el).fontSize);
  expect(pillFont).toBe("13px");
  const moreBtn = page.locator(".sc2-modifier-more");
  await expect(moreBtn).toBeVisible();
  await expect(moreBtn).toContainText(/\+\d+ more/);

  // Inline Cover stays compact beside the primary Resolve button
  const coverBox = await coverSelect.boundingBox();
  const primaryBtn = page.locator('button[data-roll-control="attackResolutionControl"]').first();
  const primaryBox = await primaryBtn.boundingBox();
  expect(Math.abs(coverBox.y - primaryBox.y)).toBeLessThanOrEqual(2);
  expect(primaryBox.width).toBeGreaterThan(coverBox.width);
  await expect(primaryBtn).toContainText("Resolve vs Defense 14: hit");

  // Keyboard selection on Cover updates the Resolve button in place
  await coverSelect.focus();
  await page.keyboard.press("ArrowDown");
  await expect(coverSelect).toHaveValue("1");
  await expect(primaryBtn).toContainText("Resolve vs Defense 14 +2 cover: hit");

  // Spend + split + Teammate die + Narrate all sit on ONE unclipped row with full accessible names
  const spendBtn = page.locator('button[data-roll-control="quickBoostControl"]');
  const generousBtn = page.locator('button[data-roll-control="generousControl"]');
  const finishBtn = page.locator('button[data-roll-control="finishControl"]');
  await expect(spendBtn).toHaveText("1 die (+2d4)");
  await expect(spendBtn).toHaveAttribute("aria-label", "Spend 1 action die (+2d4)");
  await expect(generousBtn).toHaveText("Teammate die");
  await expect(generousBtn).toHaveAttribute("aria-label", "Generous teammate die");
  await expect(finishBtn).toHaveText("Narrate");
  await expect(finishBtn).toHaveAttribute("aria-label", /Narrate and finish/);
  const spendBox = await spendBtn.boundingBox();
  const generousBox = await generousBtn.boundingBox();
  const finishBox = await finishBtn.boundingBox();
  expect(Math.abs(spendBox.y - generousBox.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(spendBox.y - finishBox.y)).toBeLessThanOrEqual(2);

  // Dark-mode parity inside Foundry v14 <ol class="chat-log themed theme-light">
  const darkSurface = await page
    .locator(".chat-message")
    .evaluate(el => getComputedStyle(el).getPropertyValue("--sc2-surface").trim().toLowerCase());
  expect(darkSurface).toBe("#171c1c");

  // Details starts closed and expands when "+N more" is clicked
  const details = page.locator(".sc2-card-details");
  await expect(details).not.toHaveAttribute("open", "");
  await moreBtn.click();
  await expect(details).toHaveAttribute("open", "");
  await expect(details.locator(".sc2-card-modifiers-full li")).toHaveCount(5);

  // 2) Unknown cover blocks one-click Resolve until the GC picks a grade
  await resetPage();
  await renderDenseCard({
    targetUuid: "Actor.target1",
    isGM: true,
    coverStatus: "unknown",
    regionCover: 0,
    withModifiers: true
  });
  await expect(strip).toBeVisible();
  await expect(targetChip).toBeVisible();
  const unknownBox = await page.locator(".chat-message").boundingBox();
  expect(unknownBox.width).toBe(292);
  await expect(page.locator(".sc2-split-more")).toHaveText("▾");
  expect(unknownBox.height).toBeLessThanOrEqual(230);
  await assertButtonsReadable();
  const unknownSelect = page.locator("select.sc2-inline-cover");
  const unknownResolve = page.locator('button[data-inline-cover-target="true"]');
  await expect(unknownSelect).toHaveValue("");
  await expect(unknownResolve).toBeDisabled();
  await unknownSelect.selectOption("2");
  await expect(unknownResolve).toBeEnabled();
  await expect(unknownResolve).toContainText("Resolve vs Defense 14 +4 cover: hit");

  // 3) Untargeted GC card (with no target at all) shows Cover? and stays <= 230px with no clipped buttons
  await resetPage();
  await renderDenseCard({
    targetUuid: "",
    isGM: true,
    coverStatus: "known",
    regionCover: 0,
    withModifiers: true,
    withFinish: true
  });
  const untargetedBox = await page.locator(".chat-message").boundingBox();
  expect(untargetedBox.height).toBeLessThanOrEqual(230);
  await expect(page.locator("select.sc2-inline-cover")).toHaveValue("");
  await assertButtonsReadable();

  // 4) Player view at 292px stays <= 230px, has no clipped buttons, and never renders .sc2-inline-cover or leaks nonzero measured cover
  await resetPage();
  const playerResult = await renderDenseCard({
    targetUuid: "Actor.target1",
    isGM: false,
    coverStatus: "known",
    regionCover: 2,
    withModifiers: true
  });
  const playerBox = await page.locator(".chat-message").boundingBox();
  expect(playerBox.height).toBeLessThanOrEqual(230);
  await assertButtonsReadable();
  await expect(page.locator(".sc2-inline-cover")).toHaveCount(0);
  await expect(page.locator(".chat-message")).not.toContainText(/\+4 cover|1\/4 \(\+2\)|1\/2 \(\+4\)|3\/4 \(\+6\)/);
  expect(playerResult.flags.inlineCover).toBeUndefined();
  expect(playerResult.flags.measuredCover).toBeUndefined();
});

test("W3.2(c): hidden NPC modifiers never render modifier pills for non-GM players", async ({ page }) => {
  await page.setContent(`<style>${systemCss()}</style><div class="theme-light">${card}</div>`);
  await page.evaluate(
    async ({ compact }) => {
      const npc = { type: "npc", uuid: "Actor.npc1", isOwner: false, system: {} };
      window.game = { user: { id: "p2", isGM: false }, scenes: { get: () => null }, actors: { get: () => null } };
      window.fromUuidSync = uuid => (uuid === "Actor.npc1" ? npc : null);
      const message = {
        isAuthor: false,
        blind: false,
        isContentVisible: true,
        speaker: { actor: "npc1" },
        flags: {
          spycraft2: {
            checkKind: "attack",
            rawTotal: 21,
            actorUuid: "Actor.npc1",
            modifiers: [{ id: "secret", label: "Hidden Ambush", value: 4, source: "npc" }]
          }
        }
      };
      (await import(compact)).compactChatCard(message, document.querySelector(".chat-message"));
    },
    { compact: uiModuleUrl("module/rolls/chat-compact.mjs") }
  );
  await expect(page.locator(".sc2-modifier-strip")).toHaveCount(0);
  await expect(page.locator(".chat-message")).not.toContainText("Hidden Ambush");
});
