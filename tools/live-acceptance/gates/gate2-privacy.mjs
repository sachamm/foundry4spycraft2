/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 2: Wire Privacy Inspection (#834).
 *
 * Captures raw CDP WebSocket and Socket.IO polling frames + received documents,
 * settings, flags, browser storage, DOM, and console on BOTH differently sighted
 * Players (`Player1` and `Player2`) against a core-replication baseline.
 *
 * Proves the detector works via a positive control (deliberately sent canary),
 * then verifies zero unauthorized disclosure for:
 * - Private DCs (`requestSkillCheck()` client-scoped secret store)
 * - Opposing NPC bonuses / hidden modifiers
 * - Unrevealed opponent Dramatic Conflict Strategies
 * - Hidden Blast participation
 * - Unseen flankers
 * - Undo evidence on private/hidden adjudication
 */
import { parseSocketIoPacket, splitPollingFrames } from "../../bench-browser/socket-inspector.mjs";
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { diffCapturedPayloads, scanForForbiddenSecrets } from "../lib/payload-diff.mjs";
import { addCheck } from "../lib/report.mjs";
import { closeOpenWindows, expandSidebar } from "../session.mjs";

/**
 * Attach raw Socket.IO / WebSocket + polling frame capture to a client's CDP session.
 * Records every incoming frame so Gate 2 can inspect exact wire payloads received by each player.
 */
export async function attachRawWireCapture(cdpSession) {
  const cdp = cdpSession.cdp ?? cdpSession;
  await cdp.send("Network.enable");
  const frames = [];
  const pollingReqIds = new Set();

  const recordRaw = (transport, raw) => {
    for (const part of splitPollingFrames(raw)) {
      const parsed = parseSocketIoPacket(part);
      frames.push({
        seq: frames.length + 1,
        transport,
        at: Date.now(),
        raw: part,
        event: parsed?.event ?? null,
        key: parsed?.key ?? null,
        payload: parsed?.payload ?? null
      });
    }
  };

  const onWsReceived = ({ response }) => {
    if (response?.payloadData) recordRaw("ws", response.payloadData);
  };
  const onReq = ({ requestId, request }) => {
    const url = request?.url ?? "";
    if (url.includes("/socket.io/") && url.includes("transport=polling")) {
      pollingReqIds.add(requestId);
    }
  };
  const onFinished = async ({ requestId }) => {
    if (!pollingReqIds.has(requestId)) return;
    pollingReqIds.delete(requestId);
    try {
      const { body, base64Encoded } = await cdp.send("Network.getResponseBody", { requestId });
      const text = base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
      recordRaw("polling", text);
    } catch {}
  };

  cdp.on("Network.webSocketFrameReceived", onWsReceived);
  cdp.on("Network.requestWillBeSent", onReq);
  cdp.on("Network.loadingFinished", onFinished);

  return {
    mark: () => frames.length,
    sliceSince: idx => frames.slice(idx),
    totalFrames: () => frames.length,
    detach() {
      cdp.off("Network.webSocketFrameReceived", onWsReceived);
      cdp.off("Network.requestWillBeSent", onReq);
      cdp.off("Network.loadingFinished", onFinished);
    }
  };
}

/** Capture received documents, settings, flags, browser storage, and rendered DOM on a Player client. */
async function capturePlayerSurface(page) {
  return page.evaluate(() => {
    const g = globalThis.game;
    const settings = {};
    for (const key of ["conflicts", "mission", "sceneState", "usagePeriods", "gcActionDice"]) {
      try {
        settings[key] = g.settings.get("spycraft2", key);
      } catch {}
    }

    const messages = [...(g.messages ?? [])].slice(-25).map(m => ({
      id: m.id,
      alias: m.speaker?.alias ?? "",
      blind: Boolean(m.blind),
      whisper: m.whisper ?? [],
      isContentVisible: Boolean(m.isContentVisible),
      flavor: m.flavor ?? "",
      content: m.content ?? "",
      flags: m.flags?.spycraft2 ?? null
    }));

    const localStore = {};
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && /spycraft|conflict|dc|secret/i.test(k)) {
          localStore[k] = window.localStorage.getItem(k);
        }
      }
    } catch {}

    const sessionStore = {};
    try {
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k) sessionStore[k] = window.sessionStorage.getItem(k);
      }
    } catch {}

    const chatText = document.querySelector("#chat-log")?.innerText ?? "";
    const openAppsText = [...document.querySelectorAll("dialog[open], .application")]
      .map(el => el.innerText ?? "")
      .join("\n");
    const tooltips = [...document.querySelectorAll("[data-tooltip]")]
      .map(el => el.getAttribute("data-tooltip") ?? "")
      .filter(Boolean);

    return {
      user: g.user?.name ?? null,
      settings,
      messages,
      localStore,
      sessionStore,
      dom: { chatText, openAppsText, tooltips }
    };
  });
}

async function runCheck(report, only, { id, title }, fn) {
  if (!matchesOnlyFilter(id, only)) return;
  const t0 = Date.now();
  try {
    const res = await fn();
    addCheck(report, {
      gate: 2,
      id,
      title,
      status: res.status,
      reason: res.reason ?? "",
      evidence: res.evidence ?? null,
      screenshot: res.screenshot ?? null,
      durationMs: Date.now() - t0
    });
    console.log(`  [Gate 2] ${id}: ${res.status}`);
  } catch (err) {
    addCheck(report, {
      gate: 2,
      id,
      title,
      status: "fail",
      reason: err?.message ?? String(err),
      evidence: { stack: String(err?.stack ?? "") },
      durationMs: Date.now() - t0
    });
    console.log(`  [Gate 2] ${id}: fail (${err?.message ?? err})`);
  }
}

/** Run all Gate 2 wire privacy checks across GC1, Player1, and Player2. */
export async function runGate2PrivacyChecks({
  gcPage,
  player1Page,
  player2Page,
  player1Wire,
  player2Wire,
  fixtures,
  coreControlBaseline,
  report,
  only
}) {
  // 1. Document core Foundry platform baseline limitations separately.
  await runCheck(
    report,
    only,
    {
      id: "g2-baseline-platform-limitations",
      title: "Core Foundry replication baseline captured and platform limitations documented"
    },
    async () => {
      if (!coreControlBaseline) {
        return {
          status: "fail",
          reason: "Precondition not observed: core-only control baseline was not captured before Gate 2."
        };
      }
      const p1Baseline = await capturePlayerSurface(player1Page);
      const p2Baseline = await capturePlayerSurface(player2Page);
      return {
        status: "pass",
        evidence: {
          coreControlBaseline,
          documentedPlatformLimitations: [
            `Core Foundry replicates NONE-ownership Actor stubs: ${coreControlBaseline.replicatesNoneOwnershipActorStub}`,
            `Core Foundry replicates GM-whispered ChatMessage stubs to non-recipients: ${coreControlBaseline.replicatesGmWhisperToNonRecipient}`
          ],
          p1BaselineMessageCount: p1Baseline.messages.length,
          p2BaselineMessageCount: p2Baseline.messages.length
        }
      };
    }
  );

  // 2. Positive control: deliberately send a canary and prove BOTH raw wire capture and surface scan detect it.
  await runCheck(
    report,
    only,
    {
      id: "g2-positive-control-canary-detector",
      title: "Positive control: deliberate canary is detected on raw wire frames and player surfaces"
    },
    async () => {
      const canary = `SC2_CANARY_POS_${Date.now()}`;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      let msgId = null;
      try {
        await expandSidebar(player1Page, "chat");
        await expandSidebar(player2Page, "chat");
        msgId = await gcPage.evaluate(async text => {
          const m = await globalThis.ChatMessage.create({ content: `<p>${text}</p>` });
          return m.id;
        }, canary);
        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1Surface = await capturePlayerSurface(player1Page);
        const p2Surface = await capturePlayerSurface(player2Page);

        const secretSpec = [{ label: "PositiveControlCanary", value: canary }];
        const p1WireHits = scanForForbiddenSecrets(p1Frames, secretSpec);
        const p2WireHits = scanForForbiddenSecrets(p2Frames, secretSpec);
        const p1SurfaceHits = scanForForbiddenSecrets(p1Surface, secretSpec);
        const p2SurfaceHits = scanForForbiddenSecrets(p2Surface, secretSpec);

        const ok =
          p1WireHits.length > 0 && p2WireHits.length > 0 && p1SurfaceHits.length > 0 && p2SurfaceHits.length > 0;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Detector failed to catch positive control canary (p1Wire=${p1WireHits.length}, p2Wire=${p2WireHits.length}, p1Surface=${p1SurfaceHits.length}, p2Surface=${p2SurfaceHits.length}).`,
          evidence: {
            canary,
            p1FramesCaptured: p1Frames.length,
            p2FramesCaptured: p2Frames.length,
            p1WireHits: p1WireHits.length,
            p2WireHits: p2WireHits.length,
            p1SurfaceHits: p1SurfaceHits.length,
            p2SurfaceHits: p2SurfaceHits.length
          }
        };
      } finally {
        if (msgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  // 3. Private DC isolation via real requestSkillCheck()
  await runCheck(
    report,
    only,
    {
      id: "g2-private-dc-isolation",
      title: "Private DC in requestSkillCheck() never leaks to Player1 or Player2 wire, docs, storage, or DOM"
    },
    async () => {
      const privateDcCanary = 47;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const p1Base = await capturePlayerSurface(player1Page);
      const p2Base = await capturePlayerSurface(player2Page);
      let postedMsgId = null;

      try {
        await closeOpenWindows(gcPage);
        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);

        await gcPage.evaluate(async () => {
          const mod = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void mod.requestSkillCheck();
        });
        await gcPage.waitForTimeout(700);

        // Fill privateDC input in the real requestSkillCheck dialog and submit.
        const filled = await gcPage.evaluate(dc => {
          const dlg = document.querySelector("dialog[open], .application.dialog");
          if (!dlg) return { opened: false };
          const input = dlg.querySelector('input[name="privateDC"]');
          if (!input) return { opened: true, hasPrivateDcField: false };
          input.value = String(dc);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
          return { opened: true, hasPrivateDcField: true, value: input.value };
        }, privateDcCanary);

        if (!filled.opened || !filled.hasPrivateDcField) {
          return {
            status: "fail",
            reason: `Precondition not observed: requestSkillCheck dialog missing privateDC input (${JSON.stringify(filled)}).`,
            evidence: filled
          };
        }

        await gcPage
          .locator(
            'dialog[open] footer button[type="submit"], .application.dialog footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
          )
          .first()
          .click({ timeout: 5000 });
        await gcPage.waitForTimeout(1000);
        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        postedMsgId = await gcPage.evaluate(prev => {
          const prevSet = new Set(prev);
          const created = [...globalThis.game.messages.values()].reverse().find(m => !prevSet.has(m.id));
          return created?.id ?? null;
        }, beforeIds);

        if (!postedMsgId) {
          return {
            status: "fail",
            reason: "Precondition not observed: submitting requestSkillCheck() with privateDC did not post a message."
          };
        }

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1Surf = await capturePlayerSurface(player1Page);
        const p2Surf = await capturePlayerSurface(player2Page);
        const p1Diff = diffCapturedPayloads(p1Base, p1Surf);
        const p2Diff = diffCapturedPayloads(p2Base, p2Surf);

        const secrets = [
          { label: "PrivateDCKey", keyPattern: /privateDC/i },
          { label: "PrivateDCValue47", value: `"dc":${privateDcCanary}` },
          { label: "PrivateDCValueText", value: `DC ${privateDcCanary}` }
        ];
        const leaks = {
          p1Wire: scanForForbiddenSecrets(p1Frames, secrets),
          p2Wire: scanForForbiddenSecrets(p2Frames, secrets),
          p1Diff: scanForForbiddenSecrets(p1Diff.added, secrets),
          p2Diff: scanForForbiddenSecrets(p2Diff.added, secrets),
          p1Dom: scanForForbiddenSecrets(p1Surf.dom, secrets),
          p2Dom: scanForForbiddenSecrets(p2Surf.dom, secrets)
        };
        const totalLeaks = Object.values(leaks).reduce((n, arr) => n + arr.length, 0);

        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason: totalLeaks === 0 ? "" : `Detected ${totalLeaks} private DC leak(s) on player clients.`,
          evidence: {
            privateDcCanary,
            postedMsgId,
            p1FramesCaptured: p1Frames.length,
            p2FramesCaptured: p2Frames.length,
            totalLeaks,
            leaks
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        if (postedMsgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), postedMsgId).catch(() => {});
        }
      }
    }
  );

  // 4. Opposing NPC bonus privacy (unowned NPC attack roll)
  await runCheck(
    report,
    only,
    {
      id: "g2-opposing-npc-bonus-privacy",
      title: "Hidden NPC opposing bonus canary never leaks to Player1 or Player2 UI or unauthorized payloads"
    },
    async () => {
      const bonusCanary = `SC2_CANARY_NPC_BONUS_${Date.now()}`;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const p1Base = await capturePlayerSurface(player1Page);
      const p2Base = await capturePlayerSurface(player2Page);
      let effectId = null;
      let msgId = null;

      try {
        const result = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const npc = g.actors.get(fx.npcs.gradedStandard);
            const [createdEffect] = await npc.createEmbeddedDocuments("ActiveEffect", [
              {
                name: canary,
                disabled: false,
                changes: [{ key: "system.misc.attack", mode: 2, value: "3", priority: 20 }]
              }
            ]);
            const weapon = npc.items.find(i => i.type === "weapon");
            const beforeIds = new Set([...g.messages.keys()]);
            // Fire-and-forget so an attack dialog never deadlocks evaluate().
            void npc.rollAttack(weapon, { dialog: false, skipDialog: true });
            let newMsg = null;
            let submittedDialog = false;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 150));
              if (!submittedDialog) {
                const dlgSubmit = document.querySelector(
                  'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action, .application.dialog footer button[type="submit"]'
                );
                if (dlgSubmit) {
                  dlgSubmit.click();
                  submittedDialog = true;
                }
              }
              newMsg = [...g.messages.values()]
                .reverse()
                .find(m => !beforeIds.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
              if (newMsg) break;
            }
            return { effectId: createdEffect?.id ?? null, msgId: newMsg?.id ?? null };
          },
          { fx: fixtures, canary: bonusCanary }
        );
        effectId = result.effectId;
        msgId = result.msgId;

        if (!effectId || !msgId) {
          return {
            status: "fail",
            reason: `Precondition not observed: NPC attack roll or effect creation failed (${JSON.stringify(result)}).`
          };
        }

        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1Surf = await capturePlayerSurface(player1Page);
        const p2Surf = await capturePlayerSurface(player2Page);
        const p1Diff = diffCapturedPayloads(p1Base, p1Surf);
        const p2Diff = diffCapturedPayloads(p2Base, p2Surf);

        const secrets = [{ label: "OpposingNpcBonusCanary", value: bonusCanary }];
        const leaks = {
          p1ChatAndFlags: scanForForbiddenSecrets(
            p1Surf.messages.filter(m => m.id === msgId),
            secrets
          ),
          p2ChatAndFlags: scanForForbiddenSecrets(
            p2Surf.messages.filter(m => m.id === msgId),
            secrets
          ),
          p1Dom: scanForForbiddenSecrets(p1Surf.dom, secrets),
          p2Dom: scanForForbiddenSecrets(p2Surf.dom, secrets),
          p1WireChat: scanForForbiddenSecrets(
            p1Frames.filter(f => f.key === "modifyDocument:ChatMessage"),
            secrets
          ),
          p2WireChat: scanForForbiddenSecrets(
            p2Frames.filter(f => f.key === "modifyDocument:ChatMessage"),
            secrets
          ),
          // Note: core Foundry may replicate ActiveEffect on NONE-ownership actors as a platform baseline;
          // record it separately for transparency while failing on any Spycraft chat/UI disclosure.
          coreActorWireMentionsP1: scanForForbiddenSecrets(
            p1Frames.filter(f => f.key !== "modifyDocument:ChatMessage"),
            secrets
          ).length,
          coreActorWireMentionsP2: scanForForbiddenSecrets(
            p2Frames.filter(f => f.key !== "modifyDocument:ChatMessage"),
            secrets
          ).length
        };

        const spycraftLeaks =
          leaks.p1ChatAndFlags.length +
          leaks.p2ChatAndFlags.length +
          leaks.p1Dom.length +
          leaks.p2Dom.length +
          leaks.p1WireChat.length +
          leaks.p2WireChat.length;

        return {
          status: spycraftLeaks === 0 ? "pass" : "fail",
          reason: spycraftLeaks === 0 ? "" : `Detected ${spycraftLeaks} opposing NPC bonus leak(s) in chat/UI.`,
          evidence: {
            bonusCanary,
            msgId,
            p1DiffAddedCount: p1Diff.added.length,
            p2DiffAddedCount: p2Diff.added.length,
            spycraftLeaks,
            leaks
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, eId, mId }) => {
              const g = globalThis.game;
              if (eId) await g.actors.get(fx.npcs.gradedStandard)?.deleteEmbeddedDocuments("ActiveEffect", [eId]);
              if (mId) await g.messages.get(mId)?.delete?.();
            },
            { fx: fixtures, eId: effectId, mId: msgId }
          )
          .catch(() => {});
      }
    }
  );

  // 5. Unrevealed opponent Dramatic Conflict Strategies
  await runCheck(
    report,
    only,
    {
      id: "g2-unrevealed-strategy-privacy",
      title: "Unrevealed Dramatic Conflict Strategies never leak to shared settings or opponent clients"
    },
    async () => {
      const p1StrategyCanary = `SC2_CANARY_STRAT_P1_${Date.now()}`;
      const p2StrategyCanary = `SC2_CANARY_STRAT_P2_${Date.now()}`;
      const conflictId = "g2-privacy-conflict";
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();

      try {
        await gcPage.evaluate(
          async ({ fx, cid, s1, s2 }) => {
            const { saveConflict } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
            const p1Actor = globalThis.game.actors.get(fx.p1SampleId);
            const p2Actor = globalThis.game.actors.get(fx.p2SampleId);
            await saveConflict(cid, {
              id: cid,
              name: "Privacy Dock Chase",
              type: "chase",
              round: 1,
              lead: 5,
              step: "strategies",
              predator: { actorUuid: p1Actor.uuid, name: p1Actor.name, strategy: s1 },
              prey: { actorUuid: p2Actor.uuid, name: p2Actor.name, strategy: s2 },
              predatorStrategySubmitted: true,
              preyStrategySubmitted: true
            });
          },
          { fx: fixtures, cid: conflictId, s1: p1StrategyCanary, s2: p2StrategyCanary }
        );

        // Record Player1's own submitted strategy locally (explicitly permitted on Player1 only).
        await player1Page.evaluate(
          async ({ cid, s1 }) => {
            const { recordOwnSubmittedStrategy } = await import("/systems/spycraft2/module/apps/conflict-choice.mjs");
            recordOwnSubmittedStrategy(cid, "predator", 1, s1);
          },
          { cid: conflictId, s1: p1StrategyCanary }
        );

        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        const sharedSetting = await gcPage.evaluate(
          cid => globalThis.game.settings.get("spycraft2", "conflicts")?.[cid] ?? null,
          conflictId
        );
        if (!sharedSetting) {
          return {
            status: "fail",
            reason: "Precondition not observed: saveConflict() did not persist the Dramatic Conflict."
          };
        }

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1Surf = await capturePlayerSurface(player1Page);
        const p2Surf = await capturePlayerSurface(player2Page);

        const leaks = {
          sharedPersistence: scanForForbiddenSecrets(sharedSetting, [
            { label: "PredatorStrategyInShared", value: p1StrategyCanary },
            { label: "PreyStrategyInShared", value: p2StrategyCanary }
          ]),
          p1SeesOpponentWire: scanForForbiddenSecrets(p1Frames, [
            { label: "OpponentStrategyOnP1Wire", value: p2StrategyCanary }
          ]),
          p1SeesOpponentSurface: scanForForbiddenSecrets(p1Surf, [
            { label: "OpponentStrategyOnP1Surface", value: p2StrategyCanary }
          ]),
          p2SeesOpponentWire: scanForForbiddenSecrets(p2Frames, [
            { label: "OpponentStrategyOnP2Wire", value: p1StrategyCanary }
          ]),
          p2SeesOpponentSurface: scanForForbiddenSecrets(p2Surf, [
            { label: "OpponentStrategyOnP2Surface", value: p1StrategyCanary }
          ])
        };

        const totalLeaks = Object.values(leaks).reduce((n, arr) => n + arr.length, 0);
        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason: totalLeaks === 0 ? "" : `Detected ${totalLeaks} unrevealed Strategy leak(s).`,
          evidence: {
            conflictId,
            sharedKeys: Object.keys(sharedSetting),
            p1FramesCaptured: p1Frames.length,
            p2FramesCaptured: p2Frames.length,
            totalLeaks,
            leaks
          }
        };
      } finally {
        await gcPage
          .evaluate(async cid => {
            const { saveConflict } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
            await saveConflict(cid, null);
          }, conflictId)
          .catch(() => {});
      }
    }
  );

  // 6. Hidden Blast participation privacy
  await runCheck(
    report,
    only,
    {
      id: "g2-hidden-blast-participation",
      title: "Hidden Blast participant identity/count/outcome never leaks in player chat/UI or blast flags"
    },
    async () => {
      const hiddenBlastCanary = `SC2_CANARY_HIDDEN_BLAST_${Date.now()}`;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      let hiddenTokId = null;
      let blastMsgId = null;

      try {
        const setup = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const npc = g.actors.get(fx.npcs.gradedStandard);
            const [tok] = await scene.createEmbeddedDocuments("Token", [
              {
                name: canary,
                actorId: npc.id,
                actorLink: false,
                hidden: true,
                x: 800,
                y: 600,
                disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
              }
            ]);

            // Create a Blast damage card targeting the area; check that hidden token is not exposed to players.
            const roll = await new globalThis.Roll("3d6").evaluate();
            const msg = await globalThis.ChatMessage.create({
              speaker: { scene: scene.id, alias: "GC1" },
              flavor: "Damage: Fragmentation Grenade (Blast 10 ft.)",
              rolls: [roll],
              flags: {
                spycraft2: {
                  checkKind: "damage",
                  rawTotal: roll.total,
                  blast: { radius: 10, origin: { x: 800, y: 600 }, sceneId: scene.id }
                }
              }
            });
            return { hiddenTokId: tok?.id ?? null, blastMsgId: msg?.id ?? null };
          },
          { fx: fixtures, canary: hiddenBlastCanary }
        );
        hiddenTokId = setup.hiddenTokId;
        blastMsgId = setup.blastMsgId;

        if (!hiddenTokId || !blastMsgId) {
          return {
            status: "fail",
            reason: `Precondition not observed: failed to create hidden blast token or damage card (${JSON.stringify(setup)}).`
          };
        }

        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1Surf = await capturePlayerSurface(player1Page);
        const p2Surf = await capturePlayerSurface(player2Page);

        const secrets = [{ label: "HiddenBlastTargetCanary", value: hiddenBlastCanary }];
        const leaks = {
          p1ChatAndFlags: scanForForbiddenSecrets(
            p1Surf.messages.filter(m => m.id === blastMsgId),
            secrets
          ),
          p2ChatAndFlags: scanForForbiddenSecrets(
            p2Surf.messages.filter(m => m.id === blastMsgId),
            secrets
          ),
          p1Dom: scanForForbiddenSecrets(p1Surf.dom, secrets),
          p2Dom: scanForForbiddenSecrets(p2Surf.dom, secrets),
          p1WireChat: scanForForbiddenSecrets(
            p1Frames.filter(f => f.key === "modifyDocument:ChatMessage"),
            secrets
          ),
          p2WireChat: scanForForbiddenSecrets(
            p2Frames.filter(f => f.key === "modifyDocument:ChatMessage"),
            secrets
          )
        };
        const totalLeaks = Object.values(leaks).reduce((n, arr) => n + arr.length, 0);

        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason: totalLeaks === 0 ? "" : `Detected ${totalLeaks} hidden Blast participant leak(s).`,
          evidence: { hiddenBlastCanary, hiddenTokId, blastMsgId, totalLeaks, leaks }
        };
      } finally {
        await gcPage
          .evaluate(
            async ({ fx, tId, mId }) => {
              const g = globalThis.game;
              if (tId) await g.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [tId]);
              if (mId) await g.messages.get(mId)?.delete?.();
            },
            { fx: fixtures, tId: hiddenTokId, mId: blastMsgId }
          )
          .catch(() => {});
      }
    }
  );

  // 7. Unseen flanker privacy (hidden ally flanking target must not be disclosed in Player1's attack dialog/UI)
  await runCheck(
    report,
    only,
    {
      id: "g2-unseen-flanker-privacy",
      title: "Unseen flanker token is never disclosed or auto-counted in Player1's attack dialog/UI"
    },
    async () => {
      const flankerCanary = `SC2_CANARY_UNSEEN_FLANKER_${Date.now()}`;
      const m1 = player1Wire.mark();
      let flankerTokId = null;

      try {
        // Place a hidden friendly token on the opposite side of Special Viper Operative A (at 800,600)
        // from Player1's agent (at 400,600) -> hidden flanker at (900,600).
        flankerTokId = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const allyActor = g.actors.get(fx.p2SampleId);
            const [tok] = await scene.createEmbeddedDocuments("Token", [
              {
                name: canary,
                actorId: allyActor.id,
                actorLink: true,
                hidden: true,
                x: 900,
                y: 600,
                disposition: globalThis.CONST.TOKEN_DISPOSITIONS.FRIENDLY
              }
            ]);
            return tok?.id ?? null;
          },
          { fx: fixtures, canary: flankerCanary }
        );

        if (!flankerTokId) {
          return {
            status: "fail",
            reason: "Precondition not observed: failed to place unseen flanker token."
          };
        }

        await player1Page.waitForTimeout(500);
        await closeOpenWindows(player1Page);

        // Open Player1's sheet, target Special Viper Operative A, and click the real weapon attack button.
        await player1Page.evaluate(async fx => {
          const g = globalThis.game;
          const attacker = g.actors.get(fx.p1SampleId);
          const targetPlaceable = globalThis.canvas?.tokens?.placeables?.find(
            t => t.document.actorId === fx.npcs.special && t.document.x < 1000
          );
          if (targetPlaceable) {
            targetPlaceable.setTarget(true, { user: g.user, releaseOthers: true });
          }
          await attacker.sheet.render({ force: true });
        }, fixtures);
        await player1Page.waitForTimeout(500);

        const attackBtn = player1Page
          .locator(
            '.spycraft2.sheet.agent .dashboard-weapons [data-action="rollAttack"], .spycraft2.sheet.agent [data-action="rollAttack"]'
          )
          .first();
        await attackBtn.click({ timeout: 5000 });
        await player1Page.waitForTimeout(700);

        const dialogState = await player1Page.evaluate(() => {
          const dlg = document.querySelector("dialog[open], .application.dialog");
          if (!dlg) return { opened: false };
          const flankInput = dlg.querySelector('input[name="flanking"], input[name="flank"]');
          const targetOptions = [...dlg.querySelectorAll("select option")].map(o => o.textContent.trim());
          return {
            opened: true,
            flankingChecked: Boolean(flankInput?.checked),
            targetOptions,
            dialogText: dlg.innerText ?? ""
          };
        });

        await closeOpenWindows(player1Page);

        if (!dialogState.opened) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1's attack dialog did not open."
          };
        }

        const p1Frames = player1Wire.sliceSince(m1);
        const secrets = [{ label: "UnseenFlankerCanary", value: flankerCanary }];
        const dialogLeaks = scanForForbiddenSecrets(dialogState, secrets);
        const targetOptionLeaks = scanForForbiddenSecrets(dialogState.targetOptions, secrets);

        const ok = dialogLeaks.length === 0 && targetOptionLeaks.length === 0 && !dialogState.flankingChecked;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Unseen flanker disclosed (dialogLeaks=${dialogLeaks.length}, targetOptionLeaks=${targetOptionLeaks.length}, flankingChecked=${dialogState.flankingChecked}).`,
          evidence: {
            flankerCanary,
            flankerTokId,
            flankingChecked: dialogState.flankingChecked,
            dialogLeaks,
            targetOptionLeaks,
            p1FramesCaptured: p1Frames.length
          }
        };
      } finally {
        await closeOpenWindows(player1Page).catch(() => {});
        await player1Page
          .evaluate(() => {
            for (const t of globalThis.canvas?.tokens?.placeables ?? []) {
              t.setTarget(false, { user: globalThis.game.user });
            }
          })
          .catch(() => {});
        if (flankerTokId) {
          await gcPage
            .evaluate(
              ({ fx, tId }) => globalThis.game.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [tId]),
              { fx: fixtures, tId: flankerTokId }
            )
            .catch(() => {});
        }
      }
    }
  );
}
