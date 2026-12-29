/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { systemCss } from "../lib/system-css.mjs";
import { serveUiModules } from "../lib/ui-test-module.mjs";

const SECRET_NAME = "Nightshade";

/**
 * Render an attack, damage, and Undo chat card inside a themed Foundry chat-log DOM for a given viewer
 * (GC or player), verifying stored document safety, rendered text, target chip, tooltips/aria-labels,
 * prose "the target" preservation, redraw, reveal, and post-recording visibility/deletion stability.
 */
async function renderCards(page, opts) {
  const moduleUrl = await serveUiModules(page);
  await page.setViewportSize({ width: 420, height: 800 });
  await page.setContent(
    `<style>${systemCss()}</style><body class="theme-light"><ol class="chat-log themed theme-light" style="width:292px;padding:0;margin:0;list-style:none;">
      <li class="chat-message message" data-message-id="m-attack">
        <header class="message-header flexrow">
          <h4 class="message-sender">Sentry 1</h4>
          <span class="flavor-text"></span>
        </header>
        <div class="message-content">
          <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d20 + 6</div><h4 class="dice-total">19</h4></div></div>
        </div>
      </li>
      <li class="chat-message message" data-message-id="m-damage">
        <header class="message-header flexrow">
          <h4 class="message-sender">Sentry 1</h4>
          <span class="flavor-text">Damage: Pistol (1d10)</span>
        </header>
        <div class="message-content">
          <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d10</div><h4 class="dice-total">7</h4></div></div>
        </div>
      </li>
      <li class="chat-message message" data-message-id="m-undo">
        <header class="message-header flexrow">
          <h4 class="message-sender">Undo</h4>
        </header>
        <div class="message-content">
          <div class="spycraft2 chat-note sc2-undo-note"><p></p></div>
        </div>
      </li>
    </ol></body>`
  );

  return page.evaluate(
    async ({ urls, opts: o }) => {
      const attacker = {
        id: "a1",
        uuid: "Actor.a1",
        documentName: "Actor",
        type: "npc",
        name: "Sentry 1",
        isOwner: o.isGM,
        visible: true,
        system: { codename: "", activeFeatNames: [] },
        items: new Map()
      };
      const target = {
        id: "t1",
        uuid: "Actor.t1",
        documentName: "Actor",
        type: "npc",
        name: o.secretName,
        isOwner: o.isGM,
        visible: true,
        hasPlayerOwner: false,
        system: {
          codename: "",
          defense: { total: 14 },
          npcType: "special",
          vitality: { value: 20, max: 20 },
          wounds: { value: 10, max: 10 }
        },
        testUserPermission: () => false
      };
      const targetObj = {
        visible: o.tokenVisible,
        center: { x: 250, y: 250 },
        name: o.secretName,
        actor: target,
        _onHoverIn() {},
        _onHoverOut() {}
      };
      const targetTokenDoc = {
        id: "tok1",
        uuid: "Scene.s1.Token.tok1",
        name: o.secretName,
        actorId: target.id,
        hidden: o.hidden,
        displayName: 50,
        actor: target,
        object: targetObj,
        parent: null
      };
      targetObj.document = targetTokenDoc;
      target.token = targetTokenDoc;
      target.getActiveTokens = () => [targetObj];

      const scene = {
        id: "s1",
        tokenVision: o.tokenVision,
        grid: { size: 100, distance: 5 },
        walls: [],
        tokens: new Map([["tok1", targetTokenDoc]])
      };
      targetTokenDoc.parent = scene;

      window.CONST = { TOKEN_DISPLAY_MODES: { NONE: 0, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 } };
      window.canvas = {
        ready: true,
        visibility: { tokenVision: o.tokenVision },
        grid: { size: 100, distance: 5 },
        walls: { placeables: [] },
        scene
      };
      const gmUser = { id: "gm1", isGM: true, active: true };
      const playerUser = { id: "p1", isGM: false, active: true };
      window.game = {
        user: o.isGM ? gmUser : playerUser,
        users: [gmUser, playerUser],
        i18n: { lang: "en" },
        settings: { get: () => false },
        scenes: { viewed: scene, active: scene, get: id => (id === "s1" ? scene : null) },
        messages: new Map(),
        actors: Object.assign([attacker, target], {
          get: id => [attacker, target].find(a => a.id === id) ?? null
        })
      };
      let targetDeleted = false;
      window.fromUuidSync = uuid => {
        if (uuid === attacker.uuid) return attacker;
        if (targetDeleted) return null;
        if (uuid === target.uuid) return target;
        if (uuid === targetTokenDoc.uuid) return targetTokenDoc;
        return null;
      };

      const outcomes = await import(urls.outcomes);
      const visibility = await import(urls.visibility);
      const controls = await import(urls.controls);
      const compact = await import(urls.compact);
      const undo = await import(urls.undo);

      const gcHidden = visibility.isTargetGCHidden(target, { tokenUuid: targetTokenDoc.uuid });
      const attackCheck = {
        checkKind: "attack",
        actorUuid: attacker.uuid,
        baseFlavor: "Attack: Beretta 92",
        rawTotal: o.outcome === "miss" ? 9 : 19,
        effectiveTotal: o.outcome === "miss" ? 9 : 19,
        naturalDie: o.outcome === "miss" ? 3 : 13,
        attackContext: {
          targetActorUuid: target.uuid,
          target: { tokenUuid: targetTokenDoc.uuid },
          ...(gcHidden ? { targetNameHidden: true } : {})
        },
        ...(o.resolved
          ? {
              successConfirmed: o.outcome !== "miss",
              attackResolution: {
                targetUuid: target.uuid,
                targetTokenUuid: targetTokenDoc.uuid,
                ...(gcHidden ? { targetNameHidden: true } : { targetName: o.secretName }),
                defense: 14,
                defenseHidden: true,
                hit: o.outcome !== "miss",
                hits: o.outcome !== "miss" ? 1 : 0,
                margin: o.outcome !== "miss" ? 5 : -5
              }
            }
          : {})
      };

      const storedFlavor = outcomes.checkFlavor(attackCheck);
      const attackMsg = {
        id: "m-attack",
        uuid: "ChatMessage.m-attack",
        isAuthor: o.isGM,
        blind: false,
        isContentVisible: true,
        speaker: { actor: attacker.id, scene: "s1" },
        flavor: storedFlavor,
        rolls: [{ total: attackCheck.rawTotal }],
        flags: { spycraft2: attackCheck }
      };

      const rawSummary = `7 lethal damage applied to ${o.secretName}`;
      const rawReportLine = `Sneak attack deals 1 stress to the target; ${o.secretName} takes 7 lethal damage.`;
      const maskedSummary = gcHidden ? visibility.maskTargetNameWithSlot(rawSummary, target) : null;
      const maskedReport = gcHidden ? visibility.maskTargetNameWithSlot(rawReportLine, target) : null;
      const storedDamageSummary = maskedSummary ? maskedSummary.text : rawSummary;

      const damageMsg = {
        id: "m-damage",
        uuid: "ChatMessage.m-damage",
        isAuthor: o.isGM,
        blind: false,
        isContentVisible: true,
        speaker: { actor: attacker.id, scene: "s1" },
        flavor: "Damage: Pistol (1d10)",
        rolls: [{ total: 7 }],
        flags: {
          spycraft2: {
            checkKind: "damage",
            actorUuid: attacker.uuid,
            rawTotal: 7,
            effectiveTotal: 7,
            sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid },
            damageApplied: [
              {
                targetUuid: target.uuid,
                name: gcHidden ? "the target" : o.secretName,
                damage: 7,
                kind: "lethal",
                summary: storedDamageSummary,
                report: [maskedReport ? maskedReport.text : rawReportLine],
                ...(gcHidden
                  ? {
                      targetNameHidden: true,
                      summaryTemplate: maskedSummary.template,
                      reportTemplates: [maskedReport.template]
                    }
                  : {})
              }
            ]
          }
        }
      };

      const undoMsg = {
        id: "m-undo",
        uuid: "ChatMessage.m-undo",
        isAuthor: true,
        author: o.isGM ? gmUser : playerUser,
        blind: false,
        isContentVisible: true,
        speaker: { alias: "Undo" },
        flags: {
          spycraft2: {
            undo: {
              label: storedDamageSummary,
              ...(gcHidden ? { targetNameHidden: true, labelTemplate: maskedSummary.template } : {}),
              damageCard: { messageId: damageMsg.id, targetUuid: target.uuid },
              entries: [{ uuid: target.uuid, name: gcHidden ? "the target" : o.secretName }],
              done: false
            }
          }
        }
      };
      window.game.messages.set(attackMsg.id, attackMsg);
      window.game.messages.set(damageMsg.id, damageMsg);
      window.game.messages.set(undoMsg.id, undoMsg);

      const renderAll = () => {
        const atkEl = document.querySelector('[data-message-id="m-attack"]');
        atkEl.querySelector(".flavor-text").innerHTML = attackMsg.flavor;
        atkEl
          .querySelectorAll(".sc2-card-target-chip, .sc2-card-details, .sc2-result-guide, .roll-controls")
          .forEach(n => n.remove());
        controls.renderCheckControls(attackMsg, atkEl);
        compact.compactChatCard(attackMsg, atkEl);

        const dmgEl = document.querySelector('[data-message-id="m-damage"]');
        dmgEl
          .querySelectorAll(
            ".sc2-card-target-chip, .sc2-card-details, .sc2-damage-results, .sc2-result-guide, .roll-controls"
          )
          .forEach(n => n.remove());
        controls.renderCheckControls(damageMsg, dmgEl);
        compact.compactChatCard(damageMsg, dmgEl);

        const undoEl = document.querySelector('[data-message-id="m-undo"]');
        undoEl.querySelector(".sc2-undo-note p").textContent = undoMsg.flags.spycraft2.undo.label;
        undoEl.querySelectorAll(".roll-controls").forEach(n => n.remove());
        undo.renderUndo(undoMsg, undoEl);
      };

      renderAll();

      const snapshot = () => {
        const atkEl = document.querySelector('[data-message-id="m-attack"]');
        const dmgEl = document.querySelector('[data-message-id="m-damage"]');
        const undoEl = document.querySelector('[data-message-id="m-undo"]');
        const collectAttrs = el =>
          [...el.querySelectorAll("*")].flatMap(n =>
            [n.getAttribute("aria-label"), n.getAttribute("data-tooltip"), n.getAttribute("title")].filter(Boolean)
          );
        return {
          storedFlavor: attackMsg.flavor,
          storedResolutionHasName: Object.hasOwn(attackMsg.flags.spycraft2.attackResolution ?? {}, "targetName"),
          attackFlavor: atkEl.querySelector(".flavor-text")?.textContent?.trim() ?? "",
          attackDetails: atkEl.querySelector(".sc2-card-details")?.textContent?.trim() ?? "",
          attackChip: atkEl.querySelector(".sc2-card-target-chip")?.textContent?.trim() ?? "",
          attackAttrs: collectAttrs(atkEl),
          damageResults: dmgEl.querySelector(".sc2-damage-results")?.textContent?.trim() ?? "",
          damageChip: dmgEl.querySelector(".sc2-card-target-chip")?.textContent?.trim() ?? "",
          damageAttrs: collectAttrs(dmgEl),
          undoText: undoEl.querySelector(".sc2-undo-note p")?.textContent?.trim() ?? "",
          undoAria: undoEl.querySelector("button.sc2-quiet-action:last-of-type")?.getAttribute("aria-label") ?? ""
        };
      };

      const initial = snapshot();

      if (o.afterAction === "reveal") {
        targetTokenDoc.hidden = false;
        targetObj.visible = true;
      } else if (o.afterAction === "leaveSightAndHideAndDelete") {
        targetObj.visible = false;
        targetTokenDoc.hidden = true;
        targetDeleted = true;
        scene.tokens.clear();
      } else if (o.afterAction === "delete") {
        targetDeleted = true;
        scene.tokens.clear();
      }
      renderAll();
      const afterRedraw = snapshot();

      return { initial, afterRedraw };
    },
    {
      urls: {
        outcomes: moduleUrl("module/rules/outcomes.mjs"),
        visibility: moduleUrl("module/rules/target-visibility.mjs"),
        controls: moduleUrl("module/apps/chat-controls.mjs"),
        compact: moduleUrl("module/rolls/chat-compact.mjs"),
        undo: moduleUrl("module/apps/undo.mjs")
      },
      opts: { secretName: SECRET_NAME, ...opts }
    }
  );
}

test("GC-hidden target: player gets neutral wording before and after Resolve (hit & miss), and sees live name after reveal while prose 'the target' stays intact", async ({
  page
}) => {
  for (const [resolved, outcome] of [
    [false, "pending"],
    [true, "hit"],
    [true, "miss"]
  ]) {
    const { initial, afterRedraw } = await renderCards(page, {
      isGM: false,
      hidden: true,
      tokenVision: true,
      tokenVisible: false,
      resolved,
      outcome
    });

    expect(initial.storedFlavor).not.toContain(SECRET_NAME);
    expect(initial.storedFlavor).toContain("Attack: Beretta 92 · at the target");
    expect(initial.storedResolutionHasName).toBe(false);

    for (const snap of [initial, afterRedraw]) {
      expect(snap.attackFlavor).toContain("Attack: Beretta 92 · at the target");
      expect(snap.attackFlavor).not.toContain(SECRET_NAME);
      expect(snap.attackDetails).not.toContain(SECRET_NAME);
      expect(snap.attackChip).toBe("");
      expect(snap.attackAttrs.join(" ")).not.toContain(SECRET_NAME);
      expect(snap.damageResults).toContain("7 lethal damage applied to the target");
      expect(snap.damageResults).toContain(
        "Sneak attack deals 1 stress to the target; the target takes 7 lethal damage."
      );
      expect(snap.damageResults).not.toContain(SECRET_NAME);
      expect(snap.damageChip).toBe("");
      expect(snap.damageAttrs.join(" ")).not.toContain(SECRET_NAME);
      expect(snap.undoText).toBe("7 lethal damage applied to the target");
      expect(snap.undoAria).toBe("Undo: 7 lethal damage applied to the target");
    }
  }

  // Reveal: player now sees live name in the target slot while prose "the target" stays untouched
  const { initial, afterRedraw } = await renderCards(page, {
    isGM: false,
    hidden: true,
    tokenVision: false,
    tokenVisible: false,
    resolved: true,
    outcome: "hit",
    afterAction: "reveal"
  });
  expect(initial.attackFlavor).not.toContain(SECRET_NAME);
  expect(afterRedraw.attackFlavor).toContain(`Attack: Beretta 92 · at ${SECRET_NAME}`);
  expect(afterRedraw.attackDetails).toContain(`Against ${SECRET_NAME}: a hit.`);
  expect(afterRedraw.attackChip).toBe(`→ ${SECRET_NAME}`);
  expect(afterRedraw.damageResults).toContain(`7 lethal damage applied to ${SECRET_NAME}`);
  expect(afterRedraw.damageResults).toContain(
    `Sneak attack deals 1 stress to the target; ${SECRET_NAME} takes 7 lethal damage.`
  );
  expect(afterRedraw.damageChip).toBe(`→ ${SECRET_NAME}`);
  expect(afterRedraw.undoText).toBe(`7 lethal damage applied to ${SECRET_NAME}`);
  expect(afterRedraw.undoAria).toBe(`Undo: 7 lethal damage applied to ${SECRET_NAME}`);
});

test("GC-hidden target: GC sees the live name (preserving prose 'the target') and falls back to neutral wording if the token is deleted", async ({
  page
}) => {
  const { initial, afterRedraw } = await renderCards(page, {
    isGM: true,
    hidden: true,
    tokenVision: true,
    tokenVisible: false,
    resolved: true,
    outcome: "hit",
    afterAction: "delete"
  });
  expect(initial.storedFlavor).not.toContain(SECRET_NAME);
  expect(initial.storedResolutionHasName).toBe(false);
  expect(initial.attackFlavor).toContain(`Attack: Beretta 92 · at ${SECRET_NAME}`);
  expect(initial.attackDetails).toContain(`Against ${SECRET_NAME}: a hit.`);
  expect(initial.attackChip).toBe(`→ ${SECRET_NAME}`);
  expect(initial.damageResults).toContain(`7 lethal damage applied to ${SECRET_NAME}`);
  expect(initial.damageResults).toContain(
    `Sneak attack deals 1 stress to the target; ${SECRET_NAME} takes 7 lethal damage.`
  );
  expect(initial.undoText).toBe(`7 lethal damage applied to ${SECRET_NAME}`);
  expect(initial.undoAria).toBe(`Undo: 7 lethal damage applied to ${SECRET_NAME}`);

  // After flagged target is deleted, GC also gets natural neutral wording
  expect(afterRedraw.attackFlavor).toContain("Attack: Beretta 92 · at the target");
  expect(afterRedraw.damageResults).toContain("7 lethal damage applied to the target");
  expect(afterRedraw.undoText).toBe("7 lethal damage applied to the target");
});

test("visible target (even with token vision on) keeps its stored name permanently after leaving sight, being hidden, or being deleted", async ({
  page
}) => {
  const { initial, afterRedraw } = await renderCards(page, {
    isGM: false,
    hidden: false,
    tokenVision: true,
    tokenVisible: true,
    resolved: true,
    outcome: "hit",
    afterAction: "leaveSightAndHideAndDelete"
  });
  expect(initial.storedFlavor).toContain(`Attack: Beretta 92 · at ${SECRET_NAME}`);
  expect(initial.storedResolutionHasName).toBe(true);
  expect(initial.attackFlavor).toContain(`Attack: Beretta 92 · at ${SECRET_NAME}`);
  expect(initial.damageResults).toContain(`7 lethal damage applied to ${SECRET_NAME}`);

  // After target leaves sight, is hidden, and is deleted, the old unflagged cards keep their stored name
  expect(afterRedraw.attackFlavor).toContain(`Attack: Beretta 92 · at ${SECRET_NAME}`);
  expect(afterRedraw.attackDetails).toContain(`Against ${SECRET_NAME}: a hit.`);
  expect(afterRedraw.damageResults).toContain(`7 lethal damage applied to ${SECRET_NAME}`);
  expect(afterRedraw.undoText).toBe(`7 lethal damage applied to ${SECRET_NAME}`);
});

test("GC-hidden standard NPC Damage save: player sees no name in stored data or DOM; GC sees live name and Undo notice", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  const runView = async ({ isGM, resultUndone = false }) => {
    await page.setViewportSize({ width: 420, height: 600 });
    await page.setContent(
      `<style>${systemCss()}</style><body class="theme-light"><ol class="chat-log themed theme-light" style="width:292px;padding:0;margin:0;list-style:none;">
        <li class="chat-message message" data-message-id="m-save">
          <header class="message-header flexrow">
            <h4 class="message-sender">Damage save</h4>
            <span class="flavor-text"></span>
          </header>
          <div class="message-content">
            <div class="dice-roll"><div class="dice-result"><div class="dice-formula">1d20 + 4</div><h4 class="dice-total">14</h4></div></div>
          </div>
        </li>
      </ol></body>`
    );
    return page.evaluate(
      async ({ urls, isGM: gm, resultUndone: undone, secretName }) => {
        const target = {
          id: "t-std",
          uuid: "Actor.t-std",
          documentName: "Actor",
          type: "npc",
          name: secretName,
          isOwner: gm,
          visible: true,
          system: { codename: "" }
        };
        const tokenDoc = {
          id: "tok-std",
          uuid: "Scene.s1.Token.tok-std",
          name: secretName,
          actorId: target.id,
          hidden: true,
          actor: target,
          object: { visible: false, document: null }
        };
        tokenDoc.object.document = tokenDoc;
        target.token = tokenDoc;
        const scene = { id: "s1", tokenVision: false, tokens: new Map([["tok-std", tokenDoc]]) };
        window.canvas = { ready: true, visibility: { tokenVision: false }, scene };
        window.game = {
          user: { id: gm ? "gm1" : "p1", isGM: gm, active: true },
          users: [
            { id: "gm1", isGM: true },
            { id: "p1", isGM: false }
          ],
          i18n: { lang: "en" },
          settings: { get: () => false },
          scenes: { viewed: scene, active: scene, get: () => scene },
          messages: new Map()
        };
        window.fromUuidSync = uuid => (uuid === target.uuid ? target : uuid === tokenDoc.uuid ? tokenDoc : null);

        const visibility = await import(urls.visibility);
        const controls = await import(urls.controls);
        const compact = await import(urls.compact);
        const undo = await import(urls.undo);

        const prefix = "Damage save DC 13 (6 lethal; 6 accumulated): +4 → <b>14</b>. ";
        const suffix = " succeeds: no mechanical effect, the damage lingers.";
        const saveMsg = {
          id: "m-save",
          uuid: "ChatMessage.m-save",
          isAuthor: gm,
          blind: false,
          whisper: ["gm1"],
          isContentVisible: gm,
          speaker: { alias: "Damage save" },
          flavor: `${prefix}the target${suffix}`,
          rolls: [{ total: 14 }],
          flags: {
            spycraft2: {
              actorUuid: target.uuid,
              targetNameHidden: true,
              flavorTemplate: `${prefix}${visibility.TARGET_NAME_SLOT}${suffix}`,
              npcDamageSave: { kind: "lethal", damage: 6 },
              ...(undone ? { resultUndone: true } : {})
            }
          }
        };

        const el = document.querySelector('[data-message-id="m-save"]');
        el.querySelector(".flavor-text").innerHTML = gm ? saveMsg.flavor : "";
        controls.renderCheckControls(saveMsg, el);
        compact.compactChatCard(saveMsg, el);
        undo.renderUndo(saveMsg, el);

        return {
          storedData: JSON.stringify({ speaker: saveMsg.speaker, flavor: saveMsg.flavor, flags: saveMsg.flags }),
          sender: el.querySelector(".message-sender")?.textContent?.trim() ?? "",
          flavor: el.querySelector(".flavor-text")?.textContent?.trim() ?? "",
          undoneNotice: el.querySelector(".sc2-undone-result")?.textContent?.trim() ?? ""
        };
      },
      {
        urls: {
          visibility: moduleUrl("module/rules/target-visibility.mjs"),
          controls: moduleUrl("module/apps/chat-controls.mjs"),
          compact: moduleUrl("module/rolls/chat-compact.mjs"),
          undo: moduleUrl("module/apps/undo.mjs")
        },
        isGM,
        resultUndone,
        secretName: SECRET_NAME
      }
    );
  };

  // Player client: stored message data and DOM contain zero trace of hidden NPC name
  const playerView = await runView({ isGM: false });
  expect(playerView.storedData).not.toContain(SECRET_NAME);
  expect(playerView.sender).toBe("Damage save");
  expect(playerView.flavor).not.toContain(SECRET_NAME);

  // GC client: sees live NPC name in speaker and flavor, and Undo marks "Save effects undone"
  const gmView = await runView({ isGM: true, resultUndone: true });
  expect(gmView.storedData).not.toContain(SECRET_NAME);
  expect(gmView.sender).toBe(SECRET_NAME);
  expect(gmView.flavor).toContain(`${SECRET_NAME} succeeds`);
  expect(gmView.undoneNotice).toContain("Save effects undone");
});
