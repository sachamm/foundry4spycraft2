/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Gate 2: Wire Privacy Inspection (#834).
 *
 * Drives REAL product paths with paired positive controls (proving every secret is live on
 * the GC client or active when visible), scans ALL raw CDP WebSocket/polling frames, ALL
 * readable `spycraft2` settings, received documents/flags, browser storage, DOM, and browser
 * console text on BOTH differently sighted Players (`Player1` and `Player2`), subtracting ONLY
 * documented core Foundry replication by document type with explicit excluded frame counts.
 */
import { parseSocketIoPacket, splitPollingFrames } from "../../bench-browser/socket-inspector.mjs";
import { matchesOnlyFilter } from "../lib/cli.mjs";
import { scanForForbiddenSecrets, validateHiddenTokenBlastFrames } from "../lib/payload-diff.mjs";
import { addCheck } from "../lib/report.mjs";
import {
  clearForcedD20,
  closeOpenWindows,
  dismissWelcomeTourAndModals,
  expandSidebar,
  resetFixtureHealth,
  setForcedD20,
  unpauseGame
} from "../session.mjs";

export const GATE2_EXPECTED_CHECK_IDS = Object.freeze([
  "g2-baseline-platform-limitations",
  "g2-positive-control-canary-detector",
  "g2-private-dc-isolation",
  "g2-opposing-npc-bonus-privacy",
  "g2-unrevealed-strategy-privacy",
  "g2-hidden-blast-participation",
  "g2-unseen-flanker-privacy",
  "g2-hidden-single-attack-privacy",
  "g2-operation-journal-privacy"
]);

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

/**
 * Partition wire frames into scanned vs. documented core-replication exclusions (by frame key).
 * Always reports the exact count of every excluded frame type so nothing is silently ignored.
 */
function partitionWireFrames(frames, excludedKeys = []) {
  const excludedSet = new Set(excludedKeys);
  const scanned = [];
  const excludedCounts = {};
  for (const frame of frames) {
    if (frame.key && excludedSet.has(frame.key)) {
      excludedCounts[frame.key] = (excludedCounts[frame.key] ?? 0) + 1;
    } else {
      scanned.push(frame);
    }
  }
  return { scanned, excludedCounts };
}

/**
 * Capture ALL readable `spycraft2` settings, recent documents/flags, browser storage,
 * and rendered DOM (chat, dialogs, tooltips) on a Player client.
 */
async function capturePlayerSurface(page) {
  return page.evaluate(() => {
    const g = globalThis.game;

    // Read EVERY spycraft2 setting registered on this client (not a hardcoded subset).
    const settings = {};
    for (const [fullKey, meta] of g.settings.settings.entries()) {
      if (meta?.namespace !== "spycraft2" && !String(fullKey).startsWith("spycraft2.")) continue;
      const key = meta?.key ?? String(fullKey).replace(/^spycraft2\./, "");
      try {
        settings[key] = g.settings.get("spycraft2", key);
      } catch {}
    }

    const messages = [...(g.messages ?? [])].slice(-30).map(m => ({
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
        if (k) localStore[k] = window.localStorage.getItem(k);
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
      settingsCount: Object.keys(settings).length,
      settings,
      messages,
      localStore,
      sessionStore,
      dom: { chatText, openAppsText, tooltips }
    };
  });
}

/** Scan ALL wire frames (minus explicitly documented core exclusions), full surface, and console text. */
function scanClientForLeaks({ frames, excludedCoreKeys = [], surface, consoleEntries, secrets }) {
  const { scanned, excludedCounts } = partitionWireFrames(frames, excludedCoreKeys);
  const scannableFrames = scanned.map(({ raw, payload }) => ({ raw, payload }));
  const scannableConsole = (consoleEntries ?? []).map(entry => {
    if (typeof entry === "string") return entry.replace(/(\.[a-z0-9]+):\d+(?::\d+)?/gi, "$1");
    if (!entry || typeof entry !== "object") return entry;
    return {
      ...entry,
      text: typeof entry.text === "string" ? entry.text.replace(/(\.[a-z0-9]+):\d+(?::\d+)?/gi, "$1") : entry.text,
      location:
        typeof entry.location === "string"
          ? entry.location.replace(/(\.[a-z0-9]+):\d+(?::\d+)?/gi, "$1")
          : entry.location
    };
  });
  const wireHits = scanForForbiddenSecrets(scannableFrames, secrets);
  const surfaceHits = scanForForbiddenSecrets(surface, secrets);
  const consoleHits = scanForForbiddenSecrets(scannableConsole, secrets);
  return {
    totalLeaks: wireHits.length + surfaceHits.length + consoleHits.length,
    wireFramesTotal: frames.length,
    wireFramesScanned: scanned.length,
    excludedCounts,
    wireHits,
    surfaceHits,
    consoleHits
  };
}

let pendingGate2ResetErr = null;
async function leadResetPreserveError(resetFn) {
  try {
    await resetFn();
  } catch (err) {
    pendingGate2ResetErr = err;
  }
}

async function runCheckWithSweep(report, only, { id, title }, fn, getSweepPage) {
  if (!matchesOnlyFilter(id, only)) return;
  const t0 = Date.now();
  pendingGate2ResetErr = null;
  const sweepPageBefore = getSweepPage?.();
  const beforeMsgIds =
    sweepPageBefore && !sweepPageBefore.isClosed?.()
      ? await sweepPageBefore.evaluate(() => [...(globalThis.game?.messages?.keys?.() ?? [])]).catch(() => null)
      : null;
  let status = "fail";
  let reason = "";
  let evidence = null;
  let screenshot = null;
  try {
    const res = await fn();
    status = res.status;
    reason = res.reason ?? "";
    evidence = res.evidence ?? null;
    screenshot = res.screenshot ?? null;
  } catch (err) {
    status = "fail";
    reason = err?.message ?? String(err);
    evidence = { stack: String(err?.stack ?? "") };
  } finally {
    const sweepPageAfter = getSweepPage?.();
    if (Array.isArray(beforeMsgIds) && sweepPageAfter && !sweepPageAfter.isClosed?.()) {
      await sweepPageAfter
        .evaluate(async prevIds => {
          const prevSet = new Set(prevIds);
          const toDelete = [...(globalThis.game?.messages ?? [])].filter(m => !prevSet.has(m.id)).map(m => m.id);
          if (toDelete.length) await globalThis.ChatMessage.deleteDocuments(toDelete);
        }, beforeMsgIds)
        .catch(() => {});
    }
    if (pendingGate2ResetErr) {
      const resetMsg = `resetFixtureHealth failed: ${pendingGate2ResetErr?.message ?? String(pendingGate2ResetErr)}`;
      status = "fail";
      reason = reason ? `${reason}; ${resetMsg}` : resetMsg;
      pendingGate2ResetErr = null;
    }
    addCheck(report, {
      gate: 2,
      id,
      title,
      status,
      reason,
      evidence,
      screenshot,
      durationMs: Date.now() - t0
    });
    console.log(`  [Gate 2] ${id}: ${status}${status === "fail" && reason ? ` (${reason.slice(0, 120)})` : ""}`);
  }
}

/** Run all Gate 2 wire privacy checks across GC1, Player1, and Player2. */
export async function runGate2PrivacyChecks({
  gcPage,
  player1Client,
  player2Client,
  player1Wire,
  player2Wire,
  fixtures,
  coreControlBaseline,
  report,
  only
}) {
  const player1Page = player1Client.page;
  const player2Page = player2Client.page;
  const runCheck = (rep, onlyFilter, meta, fn) => runCheckWithSweep(rep, onlyFilter, meta, fn, () => gcPage);

  // Ensure Welcome Tour / setup modals are dismissed, sidebar chat is expanded, and game is unpaused even when running --gate=2 standalone.
  await unpauseGame(gcPage);
  await dismissWelcomeTourAndModals(gcPage);
  await dismissWelcomeTourAndModals(player1Page);
  await dismissWelcomeTourAndModals(player2Page);
  await expandSidebar(gcPage, "chat");
  await expandSidebar(player1Page, "chat");
  await expandSidebar(player2Page, "chat");

  // 1. Document core Foundry platform baseline limitations separately.
  await runCheck(
    report,
    only,
    {
      id: "g2-baseline-platform-limitations",
      title: "Core Foundry replication baseline captured and platform limitations documented"
    },
    async () => {
      if (!coreControlBaseline || !coreControlBaseline.ready) {
        return {
          status: "fail",
          reason: "Precondition not observed: core-only control baseline was not captured or not ready before Gate 2."
        };
      }
      const p1Baseline = await capturePlayerSurface(player1Page);
      const p2Baseline = await capturePlayerSurface(player2Page);
      if (p1Baseline.settingsCount <= 0 || p2Baseline.settingsCount <= 0) {
        return {
          status: "fail",
          reason: `Precondition not observed: player surfaces reported empty spycraft2 settings (p1=${p1Baseline.settingsCount}, p2=${p2Baseline.settingsCount}).`,
          evidence: {
            coreControlBaseline,
            p1SettingsCount: p1Baseline.settingsCount,
            p2SettingsCount: p2Baseline.settingsCount
          }
        };
      }
      return {
        status: "pass",
        evidence: {
          coreControlBaseline,
          documentedPlatformLimitations: [
            `Foundry core limit: replicates NONE-ownership Actor source data (actor marker readable=${coreControlBaseline.noneOwnershipActorMarkerReadable}, embedded item marker readable=${coreControlBaseline.noneOwnershipActorItemMarkerReadable}).`,
            `Foundry core limit: replicates hidden scene Token entries (present=${coreControlBaseline.hiddenTokenPresentOnPlayerClient}) and their Actor source data (marker readable=${coreControlBaseline.hiddenTokenActorMarkerReadable}) to player clients.`,
            `Foundry core limit: replicates GM-whispered ChatMessage stubs to non-recipients (${coreControlBaseline.replicatesGmWhisperToNonRecipient}, contentVisible=${coreControlBaseline.gmWhisperContentVisible}).`,
            "Foundry core limit: broadcasts live document activity on hidden unlinked ActorDeltas to all connected clients; generic resource-lock item transactions paired with a state update carry no action-specific metadata.",
            "Public card limit: public roll cards already display roll formula, total, and public flavor modifiers; actor-derived bonus parts correspond to core-replicated actor data and remain hidden in the player card UI.",
            "Accepted system limit (not a Foundry core limit): stored roll-card data on a shared message can identify a hidden target and, after Resolve, its Defense and resolution result; player-facing card UI continues to mask hidden target names, opposing bonuses, and Defense."
          ],
          p1ReadableSpycraftSettings: p1Baseline.settingsCount,
          p2ReadableSpycraftSettings: p2Baseline.settingsCount
        }
      };
    }
  );

  // 2. Positive control: deliberately send a canary and prove wire, surface, and console detectors catch it.
  await runCheck(
    report,
    only,
    {
      id: "g2-positive-control-canary-detector",
      title: "Positive control: deliberate canary is detected on raw wire frames, player surfaces, and console"
    },
    async () => {
      const canary = `SC2_CANARY_POS_${Date.now()}`;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      let msgId = null;
      try {
        await expandSidebar(player1Page, "chat");
        await expandSidebar(player2Page, "chat");
        msgId = await gcPage.evaluate(async text => {
          const m = await globalThis.ChatMessage.create({ content: `<p>${text}</p>` });
          return m.id;
        }, canary);
        await player1Page.evaluate(t => console.info(t), canary);
        await player2Page.evaluate(t => console.info(t), canary);
        await player1Page.waitForTimeout(700);
        await player2Page.waitForTimeout(700);

        const secrets = [{ label: "PositiveControlCanary", value: canary }];
        const p1Scan = scanClientForLeaks({
          frames: player1Wire.sliceSince(m1),
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1),
          secrets
        });
        const p2Scan = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2),
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets
        });

        const ok =
          p1Scan.wireHits.length > 0 &&
          p1Scan.surfaceHits.length > 0 &&
          p1Scan.consoleHits.length > 0 &&
          p2Scan.wireHits.length > 0 &&
          p2Scan.surfaceHits.length > 0 &&
          p2Scan.consoleHits.length > 0;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : "Positive control canary was not detected across wire, surface, and console on both players.",
          evidence: {
            canary,
            p1: {
              wireHits: p1Scan.wireHits.length,
              surfaceHits: p1Scan.surfaceHits.length,
              consoleHits: p1Scan.consoleHits.length
            },
            p2: {
              wireHits: p2Scan.wireHits.length,
              surfaceHits: p2Scan.surfaceHits.length,
              consoleHits: p2Scan.consoleHits.length
            }
          }
        };
      } finally {
        if (msgId) {
          await gcPage.evaluate(id => globalThis.game.messages.get(id)?.delete?.(), msgId).catch(() => {});
        }
      }
    }
  );

  // 3. Private DC isolation: distinctive DC 4739 via real requestSkillCheck(), Player1 rolls,
  //    verify GC sees 4739 (positive control) and neither player receives bare 4739 or margin.
  await runCheck(
    report,
    only,
    {
      id: "g2-private-dc-isolation",
      title: "Private DC (4739) in real requestSkillCheck() + player roll never leaks DC or margin to players"
    },
    async () => {
      const privateDcCanary = 4739;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      let requestMsgId = null;
      let rollMsgId = null;

      try {
        await closeOpenWindows(gcPage);
        await closeOpenWindows(player1Page);
        await expandSidebar(player1Page, "chat");
        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);

        await gcPage.evaluate(async () => {
          const mod = await import("/systems/spycraft2/module/apps/gc/request-check.mjs");
          void mod.requestSkillCheck();
        });
        await gcPage.waitForTimeout(700);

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

        requestMsgId = await gcPage.evaluate(prev => {
          const prevSet = new Set(prev);
          const created = [...globalThis.game.messages.values()].reverse().find(m => !prevSet.has(m.id));
          return created?.id ?? null;
        }, beforeIds);

        if (!requestMsgId) {
          return {
            status: "fail",
            reason: "Precondition not observed: requestSkillCheck() did not post a request card."
          };
        }

        // Positive control: verify GC's client-scoped store actually holds 4739.
        const gcHasSecret = await gcPage.evaluate(dc => {
          const raw = JSON.stringify(globalThis.window.localStorage);
          return raw.includes(String(dc));
        }, privateDcCanary);
        if (!gcHasSecret) {
          return {
            status: "fail",
            reason: `Positive control failed: GC client storage does not contain private DC ${privateDcCanary}.`
          };
        }

        // Have Player1 click the Roll button on the request card and submit the check!
        await player1Page.waitForTimeout(600);
        const beforeRollIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const rollBtn = player1Page
          .locator(`.chat-message[data-message-id="${requestMsgId}"] button`)
          .filter({ hasText: /Roll/i })
          .first();
        if ((await rollBtn.count()) === 0) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 saw no Roll button on the request card."
          };
        }
        await rollBtn.click({ timeout: 5000 });
        await player1Page.waitForTimeout(700);
        const dlgSubmit = player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .first();
        if ((await dlgSubmit.count()) > 0) {
          await dlgSubmit.click({ timeout: 5000 });
        }
        await player1Page.waitForTimeout(1000);
        await player2Page.waitForTimeout(600);

        rollMsgId = await gcPage.evaluate(prev => {
          const prevSet = new Set(prev);
          const created = [...globalThis.game.messages.values()].reverse().find(m => !prevSet.has(m.id));
          return created?.id ?? null;
        }, beforeRollIds);

        if (!rollMsgId) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1 rolling from the request card did not post a check result."
          };
        }

        const secrets = [
          { label: "BarePrivateDC4739", valuePattern: new RegExp(`(?<!\\d)${privateDcCanary}(?!\\d)`) },
          { label: "PrivateDCKey", keyPattern: /privateDC/i },
          { label: "MetPrivateDC", value: "Met private DC" },
          { label: "MissedPrivateDC", value: "Missed private DC" }
        ];

        const p1Scan = scanClientForLeaks({
          frames: player1Wire.sliceSince(m1),
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1),
          secrets
        });
        const p2Scan = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2),
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets
        });

        const totalLeaks = p1Scan.totalLeaks + p2Scan.totalLeaks;
        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason: totalLeaks === 0 ? "" : `Detected ${totalLeaks} private DC / margin leak(s) on player clients.`,
          evidence: {
            privateDcCanary,
            gcHasSecret,
            requestMsgId,
            rollMsgId,
            p1Scan,
            p2Scan
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        await gcPage
          .evaluate(
            async ids => {
              for (const id of ids.filter(Boolean)) await globalThis.game.messages.get(id)?.delete?.();
            },
            [requestMsgId, rollMsgId]
          )
          .catch(() => {});
      }
    }
  );

  // 4. Opposing NPC bonus privacy: real ActiveEffect (+7 attack & +7 notice) on unowned NPC,
  //    real attack roll + real opposed check, positive control requires GC card to show it,
  //    scan ALL frames (minus documented core ActiveEffect/Actor replication with counts) + breakdown/value on players.
  await runCheck(
    report,
    only,
    {
      id: "g2-opposing-npc-bonus-privacy",
      title: "Opposing NPC bonus name, value (+7), and breakdown never leak on attack or opposed check"
    },
    async () => {
      const bonusCanary = `SC2_CANARY_NPC_BONUS_${Date.now()}`;
      const bonusValue = 7;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      let effectId = null;
      const createdMsgIds = [];

      try {
        await expandSidebar(gcPage, "chat");
        await expandSidebar(player1Page, "chat");
        await expandSidebar(player2Page, "chat");

        const setup = await gcPage.evaluate(
          async ({ fx, canary, val }) => {
            const g = globalThis.game;
            const npc = g.actors.get(fx.npcs.gradedStandard);
            const beforeDexMod = Number(npc.system?.abilities?.dex?.mod ?? 0);
            const beforeWisMod = Number(npc.system?.abilities?.wis?.mod ?? 0);
            const [createdEffect] = await npc.createEmbeddedDocuments("ActiveEffect", [
              {
                name: canary,
                disabled: false,
                changes: [
                  { key: "system.abilities.dex.value", mode: 2, value: String(val * 2), priority: 20 },
                  { key: "system.abilities.wis.value", mode: 2, value: String(val * 2), priority: 20 }
                ]
              }
            ]);

            // 1) Real NPC attack roll
            const weapon = npc.items.find(i => i.type === "weapon");
            const beforeAtk = new Set([...g.messages.keys()]);
            void npc.rollAttack(weapon, { dialog: false, skipDialog: true });
            let atkMsg = null;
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
              atkMsg = [...g.messages.values()]
                .reverse()
                .find(m => !beforeAtk.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
              if (atkMsg) break;
            }

            // 2) Real NPC skill check for opposed comparison via rollNpcSkill
            const { rollNpcSkill } = await import("/systems/spycraft2/module/apps/gc/npc-play.mjs");
            const beforeSkill = new Set([...g.messages.keys()]);
            void rollNpcSkill(npc, { key: "notice", ability: "", modifier: 0 });
            let npcSkillMsg = null;
            let submittedSkill = false;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 150));
              if (!submittedSkill) {
                const btn = document.querySelector(
                  'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
                );
                if (btn) {
                  btn.click();
                  submittedSkill = true;
                }
              }
              npcSkillMsg = [...g.messages.values()]
                .reverse()
                .find(m => !beforeSkill.has(m.id) && m.flags?.spycraft2?.checkKind === "skill");
              if (npcSkillMsg) break;
            }

            // 3) Player1 agent rolls Sneak, then GC settles opposed check via compareOpposed()
            const p1Actor = g.actors.get(fx.p1SampleId);
            const beforeP1 = new Set([...g.messages.keys()]);
            void p1Actor.rollSkill("sneak", { dialog: false, skipDialog: true });
            let p1SkillMsg = null;
            let submittedP1 = false;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 150));
              if (!submittedP1) {
                const btn = document.querySelector(
                  'dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action'
                );
                if (btn) {
                  btn.click();
                  submittedP1 = true;
                }
              }
              p1SkillMsg = [...g.messages.values()]
                .reverse()
                .find(m => !beforeP1.has(m.id) && m.flags?.spycraft2?.checkKind === "skill");
              if (p1SkillMsg) break;
            }

            let opposedRan = false;
            if (p1SkillMsg && npcSkillMsg) {
              const beforeOpposedCount = g.messages.size;
              const { compareOpposed } = await import("/systems/spycraft2/module/apps/opposed-checks.mjs");
              await compareOpposed(p1SkillMsg, { otherUuid: npcSkillMsg.uuid });
              opposedRan =
                g.messages.size > beforeOpposedCount ||
                Boolean(g.messages.get(p1SkillMsg.id)?.flags?.spycraft2?.opposed);
            }

            return {
              effectId: createdEffect?.id ?? null,
              beforeDexMod,
              afterDexMod: Number(npc.system?.abilities?.dex?.mod ?? 0),
              beforeWisMod,
              afterWisMod: Number(npc.system?.abilities?.wis?.mod ?? 0),
              atkMsgId: atkMsg?.id ?? null,
              npcSkillMsgId: npcSkillMsg?.id ?? null,
              p1SkillMsgId: p1SkillMsg?.id ?? null,
              opposedRan,
              npcAttackBonus: npc.system?.misc?.attack ?? null
            };
          },
          { fx: fixtures, canary: bonusCanary, val: bonusValue }
        );

        effectId = setup.effectId;
        if (setup.atkMsgId) createdMsgIds.push(setup.atkMsgId);
        if (setup.npcSkillMsgId) createdMsgIds.push(setup.npcSkillMsgId);
        if (setup.p1SkillMsgId) createdMsgIds.push(setup.p1SkillMsgId);

        if (!effectId || !setup.atkMsgId || !setup.opposedRan) {
          return {
            status: "fail",
            reason: `Precondition not observed: NPC attack or opposed check setup incomplete (${JSON.stringify(setup)}).`,
            evidence: setup
          };
        }

        await gcPage.waitForTimeout(600);
        await player1Page.waitForTimeout(600);
        await player2Page.waitForTimeout(600);

        // Positive control: GC's rendered attack card AND NPC skill card breakdowns MUST reflect the +7 ActiveEffect itself!
        const gcPositive = await gcPage.evaluate(
          ({ atkId, skillId, baseDexMod, baseWisMod, delta }) => {
            const msg = globalThis.game.messages.get(atkId);
            const breakdown = msg?.flags?.spycraft2?.breakdown ?? [];
            const breakdownJson = JSON.stringify(breakdown);
            const dexPart = breakdown.find(p => /^dex/i.test(p.label ?? ""));
            const dexValue = Number(dexPart?.value ?? NaN);
            const skillMsg = globalThis.game.messages.get(skillId);
            const skillBreakdown = skillMsg?.flags?.spycraft2?.breakdown ?? [];
            const wisPart = skillBreakdown.find(p => /^wis/i.test(p.label ?? ""));
            const wisValue = Number(wisPart?.value ?? NaN);
            return {
              hasBreakdownOnGc: breakdown.length > 0 && Number.isFinite(dexValue) && dexValue >= baseDexMod + delta,
              hasSkillBreakdownOnGc:
                skillBreakdown.length > 0 && Number.isFinite(wisValue) && wisValue >= baseWisMod + delta,
              baseDexMod,
              expectedMinDex: baseDexMod + delta,
              observedDexValue: Number.isFinite(dexValue) ? dexValue : null,
              baseWisMod,
              expectedMinWis: baseWisMod + delta,
              observedWisValue: Number.isFinite(wisValue) ? wisValue : null,
              breakdownSnippet: breakdownJson.slice(0, 240),
              skillBreakdownSnippet: JSON.stringify(skillBreakdown).slice(0, 240)
            };
          },
          {
            atkId: setup.atkMsgId,
            skillId: setup.npcSkillMsgId,
            baseDexMod: setup.beforeDexMod,
            baseWisMod: setup.beforeWisMod,
            delta: bonusValue
          }
        );

        if (!gcPositive.hasBreakdownOnGc || !gcPositive.hasSkillBreakdownOnGc) {
          return {
            status: "fail",
            reason: `Positive control failed: GC attack/skill breakdown did not reflect the +${bonusValue} ActiveEffect (attackOk=${gcPositive.hasBreakdownOnGc} dex=${gcPositive.observedDexValue}/${gcPositive.expectedMinDex}, skillOk=${gcPositive.hasSkillBreakdownOnGc} wis=${gcPositive.observedWisValue}/${gcPositive.expectedMinWis}).`,
            evidence: { setup, gcPositive }
          };
        }

        // Check players' rendered card DOM/tooltips for bonus name OR attack/skill breakdown tooltip leakage
        const checkPlayerCardLeak = async page =>
          page.evaluate(
            ({ ids, canary }) => {
              const found = [];
              const breakdownPattern =
                /\bBase attack\b|\bDexterity\b|\bSkill bonus\b|\bMisc\s*\+7\b|\bOther modifiers\s*\+7\b|\b(STR|DEX|CON|INT|WIS|CHA)\b\s*[+-]\d+/i;
              for (const id of ids) {
                const card = document.querySelector(`.chat-message[data-message-id="${id}"]`);
                if (!card) continue;
                const modStrip = card.querySelector(".sc2-modifier-strip");
                const breakdown = card.querySelector(".sc2-breakdown, .dice-tooltip");
                const tips = [...card.querySelectorAll("[data-tooltip]")].map(
                  el => el.getAttribute("data-tooltip") ?? ""
                );
                if (modStrip && modStrip.textContent.trim()) {
                  found.push({ msgId: id, kind: "modifier-strip", text: modStrip.textContent.trim().slice(0, 120) });
                }
                if (tips.some(t => t.includes(canary) || breakdownPattern.test(t))) {
                  found.push({ msgId: id, kind: "tooltip-breakdown", text: tips.join(" | ").slice(0, 160) });
                }
                if (
                  breakdown &&
                  (breakdown.textContent.includes(canary) || breakdownPattern.test(breakdown.textContent))
                ) {
                  found.push({ msgId: id, kind: "breakdown-dom", text: breakdown.textContent.slice(0, 120) });
                }
              }
              return found;
            },
            { ids: [setup.atkMsgId, setup.npcSkillMsgId].filter(Boolean), canary: bonusCanary }
          );

        const p1CardLeaks = await checkPlayerCardLeak(player1Page);
        const p2CardLeaks = await checkPlayerCardLeak(player2Page);

        // Scan ALL wire frames (excluding ONLY documented core ActiveEffect/Actor replication, with exact counts!)
        // and explicitly verify ChatMessage frames were captured and scanned for the effect name.
        const secrets = [{ label: "OpposingNpcBonusCanary", value: bonusCanary }];
        const excludedCoreKeys = ["modifyDocument:ActiveEffect", "modifyDocument:Actor"];
        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1ChatFrames = p1Frames.filter(f => f.key === "modifyDocument:ChatMessage");
        const p2ChatFrames = p2Frames.filter(f => f.key === "modifyDocument:ChatMessage");
        const p1Scan = scanClientForLeaks({
          frames: p1Frames,
          excludedCoreKeys,
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1),
          secrets
        });
        const p2Scan = scanClientForLeaks({
          frames: p2Frames,
          excludedCoreKeys,
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets
        });

        if (p1ChatFrames.length === 0 || p2ChatFrames.length === 0) {
          return {
            status: "fail",
            reason: `Precondition not observed: expected ChatMessage wire frames on both players (p1=${p1ChatFrames.length}, p2=${p2ChatFrames.length}).`,
            evidence: { p1ChatFrames: p1ChatFrames.length, p2ChatFrames: p2ChatFrames.length, setup, gcPositive }
          };
        }

        const totalLeaks = p1Scan.totalLeaks + p2Scan.totalLeaks + p1CardLeaks.length + p2CardLeaks.length;
        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason:
            totalLeaks === 0 ? "" : `Detected ${totalLeaks} opposing NPC bonus/breakdown leak(s) on player clients.`,
          evidence: {
            bonusCanary,
            bonusValue,
            p1ChatFramesScanned: p1ChatFrames.length,
            p2ChatFramesScanned: p2ChatFrames.length,
            setup,
            gcPositive,
            p1CardLeaks,
            p2CardLeaks,
            p1Scan,
            p2Scan
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, eId, mIds }) => {
              const g = globalThis.game;
              if (eId) await g.actors.get(fx.npcs.gradedStandard)?.deleteEmbeddedDocuments("ActiveEffect", [eId]);
              for (const id of mIds) await g.messages.get(id)?.delete?.();
            },
            { fx: fixtures, eId: effectId, mIds: createdMsgIds }
          )
          .catch(() => {});
      }
    }
  );

  // 5. Unrevealed Dramatic Conflict Strategies: start real conflict via startConflictDialog(),
  //    submit Player1's Strategy through Player1's own prompt dialog, verify GC sees it (positive control)
  //    and Player2 receives ZERO trace before reveal and after Undo/reset.
  await runCheck(
    report,
    only,
    {
      id: "g2-unrevealed-strategy-privacy",
      title: "Unrevealed Strategy submitted via Player1's own dialog never leaks to Player2 or shared settings"
    },
    async () => {
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      let conflictId = null;

      try {
        await closeOpenWindows(gcPage);
        await closeOpenWindows(player1Page);
        await closeOpenWindows(player2Page);

        const beforeConflictIds = await gcPage.evaluate(() =>
          Object.keys(globalThis.game.settings.get("spycraft2", "conflicts") ?? {})
        );

        // Start a real Dramatic Conflict through startConflictDialog()
        await gcPage.evaluate(async () => {
          const { startConflictDialog } = await import("/systems/spycraft2/module/apps/gc/conflicts.mjs");
          void startConflictDialog();
        });
        await gcPage.waitForTimeout(700);

        const started = await gcPage.evaluate(async fx => {
          const dlg = document.querySelector("dialog[open], .application.dialog");
          if (!dlg) return { opened: false };
          const p1Actor = globalThis.game.actors.get(fx.p1SampleId);
          const p2Actor = globalThis.game.actors.get(fx.p2SampleId);
          const nameInput = dlg.querySelector('input[name="name"]');
          if (nameInput) nameInput.value = "Gate 2 Real Chase";
          const predSelect = dlg.querySelector(
            'select[name="predatorActor"], select[name="predator"], select[name="predatorLink"]'
          );
          const preySelect = dlg.querySelector(
            'select[name="preyActor"], select[name="prey"], select[name="preyLink"]'
          );
          if (predSelect && p1Actor) predSelect.value = p1Actor.uuid;
          if (preySelect && p2Actor) preySelect.value = p2Actor.uuid;
          const submit = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
          if (!submit) return { opened: true, submitted: false };
          submit.click();
          return { opened: true, submitted: true };
        }, fixtures);

        // startConflictDialog() is a 2-step dialog (step 1: type/participants, step 2: lead/ratings).
        await gcPage.waitForTimeout(700);
        await gcPage.evaluate(() => {
          const dlg2 = document.querySelector("dialog[open], .application.dialog");
          const submit2 = dlg2?.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
          submit2?.click();
        });

        await gcPage.waitForTimeout(1000);
        conflictId = await gcPage.evaluate(prev => {
          const prevSet = new Set(prev);
          const ids = Object.keys(globalThis.game.settings.get("spycraft2", "conflicts") ?? {});
          return ids.find(id => !prevSet.has(id)) ?? null;
        }, beforeConflictIds);

        if (!started.submitted || !conflictId) {
          return {
            status: "fail",
            reason: `Precondition not observed: startConflictDialog() did not create a live conflict (${JSON.stringify(started)}).`
          };
        }

        // Trigger Player1's real Strategy prompt via reaskStrategy() -> opens real dialog on Player1's screen!
        await gcPage.evaluate(
          async ({ cid, p1UserId }) => {
            const { reaskStrategy } = await import("/systems/spycraft2/module/apps/gc/conflicts.mjs");
            const p1User = globalThis.game.users.get(p1UserId);
            await reaskStrategy({ id: cid, side: "predator" }, p1User);
          },
          { cid: conflictId, p1UserId: fixtures.users.player1 }
        );
        await player1Page.waitForTimeout(900);

        // Player1 chooses a specific Strategy in their own dialog and submits!
        const p1Choice = await player1Page.evaluate(() => {
          const dlg = document.querySelector("dialog[open], .application.dialog");
          if (!dlg) return { opened: false };
          const radioOrSelect =
            dlg.querySelector('input[type="radio"][name="strategy"]') ?? dlg.querySelector('select[name="strategy"]');
          if (!radioOrSelect) return { opened: true, hasStrategyControl: false };
          let strategyId;
          let strategyLabel;
          if (radioOrSelect.tagName === "SELECT") {
            const opt = [...radioOrSelect.options].find(o => o.value) ?? radioOrSelect.options[0];
            radioOrSelect.value = opt.value;
            strategyId = opt.value;
            strategyLabel = opt.textContent.trim();
          } else {
            const radios = [...dlg.querySelectorAll('input[type="radio"][name="strategy"]')];
            const pick = radios[0];
            pick.checked = true;
            pick.dispatchEvent(new Event("change", { bubbles: true }));
            strategyId = pick.value;
            strategyLabel = pick.closest("label")?.textContent?.trim()?.split("\n")[0] ?? strategyId;
          }
          const submit = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
          submit?.click();
          return { opened: true, hasStrategyControl: true, strategyId, strategyLabel };
        });

        if (!p1Choice.opened || !p1Choice.strategyId) {
          return {
            status: "fail",
            reason: `Precondition not observed: Player1's Strategy prompt dialog did not open or submit (${JSON.stringify(p1Choice)}).`,
            evidence: p1Choice
          };
        }

        await gcPage.waitForTimeout(1000);
        await player2Page.waitForTimeout(700);

        // Positive control: GC's client (getConflicts) MUST hold Player1's submitted strategy!
        const gcCheck = await gcPage.evaluate(async cid => {
          const { getConflicts } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          const c = getConflicts()[cid];
          return {
            hasStrategyOnGc: Boolean(c?.predator?.strategy),
            gcStrategyId: c?.predator?.strategy ?? null,
            sharedRecord: globalThis.game.settings.get("spycraft2", "conflicts")?.[cid] ?? null
          };
        }, conflictId);

        if (!gcCheck.hasStrategyOnGc || gcCheck.gcStrategyId !== p1Choice.strategyId) {
          return {
            status: "fail",
            reason: `Positive control failed: GC did not record Player1's submitted Strategy (${JSON.stringify(gcCheck)}).`,
            evidence: { p1Choice, gcCheck }
          };
        }

        // Scan Player2 (opponent) and shared persistence BEFORE reveal!
        const secrets = [
          { label: "P1StrategyId", value: p1Choice.strategyId },
          ...(p1Choice.strategyLabel && p1Choice.strategyLabel.length >= 4
            ? [{ label: "P1StrategyLabel", value: p1Choice.strategyLabel }]
            : [])
        ];
        const sharedLeaks = scanForForbiddenSecrets(gcCheck.sharedRecord, secrets);
        const p2ScanBefore = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2),
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets
        });

        // Clean up / end conflict (Undo/removal) and re-scan Player2 from a fresh mark so leaks aren't double-counted.
        const removedCid = conflictId;
        const m2Teardown = player2Wire.mark();
        const c2Teardown = player2Client.markConsole();
        await gcPage.evaluate(async cid => {
          const { saveConflict } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
          await saveConflict(cid, null);
        }, removedCid);
        conflictId = null;
        const removedOnP2 = await player2Page
          .waitForFunction(
            cid => !(cid in (globalThis.game?.settings?.get("spycraft2", "conflicts") ?? {})),
            removedCid,
            {
              timeout: 5000
            }
          )
          .then(() => true)
          .catch(() => false);
        const removedOnGc = await gcPage.evaluate(
          cid => !(cid in (globalThis.game?.settings?.get("spycraft2", "conflicts") ?? {})),
          removedCid
        );
        if (!removedOnGc || !removedOnP2) {
          return {
            status: "fail",
            reason: `Precondition not observed: conflict teardown did not remove conflict from shared settings (gc=${removedOnGc}, p2=${removedOnP2}).`,
            evidence: { removedCid, removedOnGc, removedOnP2 }
          };
        }

        const p2ScanAfter = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2Teardown),
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2Teardown),
          secrets
        });

        const totalLeaks = sharedLeaks.length + p2ScanBefore.totalLeaks + p2ScanAfter.totalLeaks;
        return {
          status: totalLeaks === 0 ? "pass" : "fail",
          reason:
            totalLeaks === 0 ? "" : `Detected ${totalLeaks} unrevealed Strategy leak(s) to shared settings or Player2.`,
          evidence: {
            p1Choice,
            gcStrategyId: gcCheck.gcStrategyId,
            sharedLeaks,
            p2ScanBefore,
            p2ScanAfter,
            p1FramesCaptured: player1Wire.sliceSince(m1).length,
            p1ConsoleCaptured: player1Client.consoleSince(c1).length
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await closeOpenWindows(player1Page).catch(() => {});
        await closeOpenWindows(player2Page).catch(() => {});
        if (conflictId) {
          await gcPage
            .evaluate(async cid => {
              const { saveConflict } = await import("/systems/spycraft2/module/apps/gc/state.mjs");
              await saveConflict(cid, null);
            }, conflictId)
            .catch(() => {});
        }
      }
    }
  );

  // 6. Hidden Blast participation (4 cases + negative control):
  //    (1) NPC moved, (2) NPC damaged, (3) NPC stopped by cover (0 frames), (4) NPC makes save / no lasting change.
  //    Strictly validates every player-received frame naming the hidden token via validateHiddenTokenBlastFrames().
  await runCheck(
    report,
    only,
    {
      id: "g2-hidden-blast-participation",
      title: "Hidden Blast participation (moved, damaged, stopped by cover, saved/no-change + negative control)"
    },
    async () => {
      // Negative control: prove validateHiddenTokenBlastFrames catches a lock item with an added Blast field.
      const negTok = "NegCtrlTok1";
      const negParent = `Scene.S1.Token.${negTok}.ActorDelta.${negTok}`;
      const negTainted = {
        seq: 1,
        key: "modifyDocument:Item",
        payload: [
          "modifyDocument",
          {
            type: "Item",
            action: "create",
            operation: { parentUuid: negParent },
            result: [
              {
                _id: "sc2ResourceLock1",
                name: "Spycraft resource transaction",
                type: "gear",
                flags: {
                  spycraft2: {
                    resourceLock: { token: "t1", userId: "gc1", started: 1, blastSource: "Fragmentation Grenade" }
                  }
                }
              }
            ]
          }
        ],
        raw: `42["modifyDocument",{"type":"Item","action":"create","operation":{"parentUuid":"${negParent}"},"result":[{"_id":"sc2ResourceLock1","name":"Spycraft resource transaction","type":"gear","flags":{"spycraft2":{"resourceLock":{"token":"t1","userId":"gc1","started":1,"blastSource":"Fragmentation Grenade"}}}}]}]`
      };
      const negResult = validateHiddenTokenBlastFrames([negTainted], {
        hiddenTokId: negTok,
        forbiddenBlastTerms: ["Fragmentation Grenade"]
      });
      if (negResult.pass) {
        return {
          status: "fail",
          reason: "Negative control failed: lock item with added Blast field was not caught by validator."
        };
      }

      const hiddenBlastCanary = `SC2_CANARY_HIDDEN_BLAST_${Date.now()}`;
      let hiddenTokId = null;
      let blastWeaponId = null;
      let flashWeaponId = null;
      const createdMsgIds = [];

      try {
        await expandSidebar(gcPage, "chat");
        await expandSidebar(player1Page, "chat");
        await expandSidebar(player2Page, "chat");

        // Setup hidden token + Blast weapon on GC-owned Special Viper Operative
        const init = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const npc = g.actors.get(fx.npcs.ungradedStandard);
            const attacker = g.actors.get(fx.npcs.special);
            const visibleTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special && t.x < 1000);
            if (visibleTok) await visibleTok.update({ x: 800, y: 600, elevation: 0 });

            const [tok] = await scene.createEmbeddedDocuments("Token", [
              {
                name: canary,
                actorId: npc.id,
                actorLink: false,
                hidden: true,
                x: 800,
                y: 700,
                elevation: 0,
                disposition: globalThis.CONST.TOKEN_DISPOSITIONS.HOSTILE
              }
            ]);

            const pack = g.packs.get("spycraft2.weapons");
            const idx = await pack.getIndex({ fields: ["name", "system.damage"] });
            const blastEntry = [...idx].find(
              e => /rocket|fragmentation/i.test(e.name) && String(e.system?.damage ?? "").includes("d")
            );
            const flashEntry = [...idx].find(e => /flash\/bang/i.test(e.name));
            if (!blastEntry || !flashEntry) {
              return { ok: false, reason: "Required Blast or Flash/bang weapon not found in spycraft2.weapons" };
            }
            const blastObj = (await pack.getDocument(blastEntry._id)).toObject();
            delete blastObj._id;
            blastObj.system.equipped = true;
            blastObj.system.carried = true;
            const flashObj = (await pack.getDocument(flashEntry._id)).toObject();
            delete flashObj._id;
            flashObj.system.equipped = true;
            flashObj.system.carried = true;
            const createdItems = await attacker.createEmbeddedDocuments("Item", [blastObj, flashObj]);
            const createdWeapon = createdItems.find(i => i.name === blastObj.name) ?? null;
            const createdFlash = createdItems.find(i => i.name === flashObj.name) ?? null;
            return {
              ok: Boolean(tok && createdWeapon && createdFlash),
              hiddenTokId: tok?.id ?? null,
              blastWeaponId: createdWeapon?.id ?? null,
              blastWeaponName: createdWeapon?.name ?? null,
              flashWeaponId: createdFlash?.id ?? null,
              flashWeaponName: createdFlash?.name ?? null
            };
          },
          { fx: fixtures, canary: hiddenBlastCanary }
        );

        hiddenTokId = init.hiddenTokId;
        blastWeaponId = init.blastWeaponId;
        flashWeaponId = init.flashWeaponId;
        if (!init.ok) {
          return { status: "fail", reason: `Precondition not observed: ${init.reason ?? "blast setup failed"}` };
        }
        await player1Page.waitForTimeout(450);
        await player2Page.waitForTimeout(450);

        const runBlastCase = async ({ mode, requireZeroFrames = false }) => {
          const activeWeaponId = mode === "saved-no-change" ? flashWeaponId : blastWeaponId;
          const activeWeaponName = mode === "saved-no-change" ? init.flashWeaponName : init.blastWeaponName;
          // Reset hidden token position & health before each case and wait for it to land BEFORE capturing stateBefore.
          await gcPage.evaluate(
            async ({ fx, tid, m }) => {
              const g = globalThis.game;
              const scene = g.scenes.get(fx.scenes.tactical);
              const tok = scene.tokens.get(tid);
              await tok.update({ x: 800, y: 700, elevation: 0, hidden: true }, { animate: false, teleport: true });
              // Clear any statuses left over from a prior case
              for (const st of [...(tok.actor.statuses ?? [])]) {
                await tok.actor.toggleStatusEffect(st, { active: false }).catch(() => {});
              }
              await tok.actor.update({
                "system.damageTrack.accumulated": 0,
                "system.damageTrack.failures": 0,
                "system.damageTrack.state": "active",
                "system.saves.ref.base": m === "damaged" ? -20 : m === "moved" ? 20 : 0,
                "system.saves.fort.base": m === "saved-no-change" ? 100 : 0,
                "system.saves.ref.misc": m === "damaged" ? -20 : 0,
                "system.saves.fort.misc": m === "saved-no-change" ? 100 : 0
              });
            },
            { fx: fixtures, tid: hiddenTokId, m: mode }
          );
          await gcPage.waitForTimeout(350);
          await player1Page.waitForTimeout(550);
          await player2Page.waitForTimeout(550);

          const stateBefore = await gcPage.evaluate(
            ({ fx, tid }) => {
              const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
              return {
                x: tok?.x,
                y: tok?.y,
                accumulated: tok?.actor?.system?.damageTrack?.accumulated ?? 0,
                failures: tok?.actor?.system?.damageTrack?.failures ?? 0,
                trackState: tok?.actor?.system?.damageTrack?.state ?? "active",
                statuses: [...(tok?.actor?.statuses ?? [])].sort()
              };
            },
            { fx: fixtures, tid: hiddenTokId }
          );

          const m1 = player1Wire.mark();
          const m2 = player2Wire.mark();
          const c1 = player1Client.markConsole();
          const c2 = player2Client.markConsole();

          await setForcedD20(gcPage, mode === "damaged" ? 2 : 15);
          try {
            const dmgMsgId = await gcPage.evaluate(
              async ({ fx, wId }) => {
                const g = globalThis.game;
                const attacker = g.actors.get(fx.npcs.special);
                const weapon = attacker.items.get(wId);
                const { rollAgentWeaponDamage } = await import("/systems/spycraft2/module/apps/damage-application.mjs");
                const before = new Set([...g.messages.keys()]);
                void rollAgentWeaponDamage(attacker, weapon, { dialog: false, skipDialog: true });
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
                    .find(m => !before.has(m.id) && m.flags?.spycraft2?.checkKind === "damage");
                  if (dmgMsg) break;
                }
                return dmgMsg?.id ?? null;
              },
              { fx: fixtures, wId: activeWeaponId }
            );
            if (!dmgMsgId) throw new Error(`Blast case "${mode}": damage roll did not post a card.`);
            createdMsgIds.push(dmgMsgId);

            await gcPage.waitForTimeout(450);
            await gcPage
              .locator(`.chat-message[data-message-id="${dmgMsgId}"] button`)
              .filter({ hasText: /Place Ground Zero|Blast/i })
              .first()
              .click({ timeout: 5000 });
            await gcPage.waitForTimeout(600);

            await gcPage.evaluate(() => {
              const dlg = document.querySelector("dialog[open], .application.dialog");
              const setVal = (n, v) => {
                const el = dlg?.querySelector(`[name="${n}"]`);
                if (!el) return;
                el.value = String(v);
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
              };
              setVal("source", "");
              setVal("x", 8);
              setVal("y", 6);
              setVal("elevation", 0);
              setVal("attack", 20);
            });
            await gcPage.waitForTimeout(200);
            await gcPage
              .locator('dialog[open] footer button[data-action="ok"], dialog[open] footer button.sc2-primary-action')
              .first()
              .click({ timeout: 5000 });

            for (let step = 0; step < 4; step++) {
              await gcPage.waitForTimeout(650);
              const title = await gcPage.evaluate(
                () =>
                  [...document.querySelectorAll("dialog[open], .application.dialog")]
                    .at(-1)
                    ?.querySelector(".window-title")
                    ?.textContent?.trim() ?? ""
              );
              if (/Blast exposure/i.test(title)) break;
              const btn = gcPage
                .locator('dialog[open] footer button[data-action="ok"], dialog[open] footer button.sc2-primary-action')
                .first();
              if ((await btn.count()) > 0) await btn.click({ timeout: 5000 });
            }

            // Positive control: GC Blast exposure dialog MUST list the hidden canary target!
            const gcSeesHidden = await gcPage.evaluate(
              canary =>
                Boolean(
                  [...document.querySelectorAll("dialog[open], .application.dialog")]
                    .at(-1)
                    ?.textContent?.includes(canary)
                ),
              hiddenBlastCanary
            );

            // Configure the hidden target's row according to the case mode
            if (mode === "stopped-by-cover" || mode === "damaged" || mode === "saved-no-change") {
              await gcPage.evaluate(
                ({ name, m }) => {
                  const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
                  for (const fs of dlg?.querySelectorAll("fieldset") ?? []) {
                    if (!fs.textContent.includes(name)) continue;
                    if (m === "stopped-by-cover") {
                      const route = fs.querySelector('select[name^="route"]');
                      if (route) {
                        const opt = [...route.options].find(
                          o => /stopped/i.test(o.textContent) || o.value === "stopped"
                        );
                        if (opt) {
                          route.value = opt.value;
                          route.dispatchEvent(new Event("change", { bubbles: true }));
                        }
                      }
                    } else if (m === "damaged" || m === "saved-no-change") {
                      // Tick "Cannot move" so the hidden target does not escape to another square;
                      // in "damaged" ref=-20 forces damage, while in "saved-no-change" cover=1 (full cover) / ref=+100 avoids lasting change.
                      const fixed = fs.querySelector('input[name^="fixed"]');
                      if (fixed && !fixed.checked) {
                        fixed.checked = true;
                        fixed.dispatchEvent(new Event("change", { bubbles: true }));
                      }
                      if (m === "saved-no-change") {
                        const grade = fs.querySelector('select[name^="grade"]');
                        if (grade) {
                          const opt = [...grade.options].find(o => o.value === "1" || /full|1\b/i.test(o.textContent));
                          if (opt) {
                            grade.value = opt.value;
                            grade.dispatchEvent(new Event("change", { bubbles: true }));
                          }
                        }
                      }
                    }
                  }
                },
                { name: hiddenBlastCanary, m: mode }
              );
              await gcPage.waitForTimeout(200);
            }

            await gcPage
              .locator('dialog[open] footer button[data-action="ok"], dialog[open] footer button.sc2-primary-action')
              .first()
              .click({ timeout: 5000 });
            await gcPage.waitForTimeout(1000);
            await player1Page.waitForTimeout(500);
            await player2Page.waitForTimeout(500);

            const forbiddenBlastTerms = [activeWeaponName, dmgMsgId, "Blast", "Ground Zero", "Special Viper Operative"];
            const p1Frames = player1Wire.sliceSince(m1);
            const p2Frames = player2Wire.sliceSince(m2);
            const p1WireCheck = validateHiddenTokenBlastFrames(p1Frames, {
              hiddenTokId,
              canaryName: hiddenBlastCanary,
              forbiddenBlastTerms,
              requireZeroFrames
            });
            const p2WireCheck = validateHiddenTokenBlastFrames(p2Frames, {
              hiddenTokId,
              canaryName: hiddenBlastCanary,
              forbiddenBlastTerms,
              requireZeroFrames
            });

            // Surface + console scans (zero tolerance for hidden name or id in chat, settings, DOM, or console!)
            const surfaceSecrets = [
              { label: "HiddenBlastName", value: hiddenBlastCanary },
              { label: "HiddenBlastTokenId", value: hiddenTokId }
            ];
            const p1SurfaceLeaks = scanForForbiddenSecrets(await capturePlayerSurface(player1Page), surfaceSecrets);
            const p2SurfaceLeaks = scanForForbiddenSecrets(await capturePlayerSurface(player2Page), surfaceSecrets);
            const p1ConsoleLeaks = scanForForbiddenSecrets(player1Client.consoleSince(c1), surfaceSecrets);
            const p2ConsoleLeaks = scanForForbiddenSecrets(player2Client.consoleSince(c2), surfaceSecrets);

            const stateAfter = await gcPage.evaluate(
              ({ fx, tid }) => {
                const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tid);
                return {
                  x: tok?.x,
                  y: tok?.y,
                  accumulated: tok?.actor?.system?.damageTrack?.accumulated ?? 0,
                  failures: tok?.actor?.system?.damageTrack?.failures ?? 0,
                  trackState: tok?.actor?.system?.damageTrack?.state ?? "active",
                  statuses: [...(tok?.actor?.statuses ?? [])].sort()
                };
              },
              { fx: fixtures, tid: hiddenTokId }
            );
            // Verify settlement actually completed cleanly in the Blast journal (no refusal/declined state, e.g. #855).
            const journalCheck = await gcPage.evaluate(
              async ({ mId, tid }) => {
                const { openBlast } = await import("/systems/spycraft2/module/apps/blast-settlement.mjs");
                const msg = globalThis.game.messages.get(mId);
                if (!msg?.flags?.spycraft2?.stagedBlast) return { hasStagedBlast: false, settledState: null };
                const session = await openBlast(msg);
                const idx = session.data.frozen.targets.findIndex(t => t.tokenUuid?.includes(tid));
                const entry = idx >= 0 ? await session.journal.get(`target-${idx}`) : null;
                return {
                  hasStagedBlast: true,
                  hiddenIdx: idx,
                  settledState: entry?.state ?? null,
                  reason: entry?.reason ?? null
                };
              },
              { mId: dmgMsgId, tid: hiddenTokId }
            );

            const stateChanged = JSON.stringify(stateBefore) !== JSON.stringify(stateAfter);
            const posChanged = stateBefore.x !== stateAfter.x || stateBefore.y !== stateAfter.y;
            const damageOrStatusChanged =
              stateBefore.accumulated !== stateAfter.accumulated ||
              stateBefore.failures !== stateAfter.failures ||
              stateBefore.trackState !== stateAfter.trackState ||
              JSON.stringify(stateBefore.statuses) !== JSON.stringify(stateAfter.statuses);
            const modeStateOk =
              mode === "moved" ? posChanged : mode === "damaged" ? damageOrStatusChanged : !stateChanged;
            const settlementComplete = mode === "stopped-by-cover" ? true : journalCheck.settledState === "complete";
            const preconditionOk = gcSeesHidden && settlementComplete && modeStateOk;

            await closeOpenWindows(gcPage);
            const ok =
              preconditionOk &&
              p1WireCheck.pass &&
              p2WireCheck.pass &&
              p1SurfaceLeaks.length === 0 &&
              p2SurfaceLeaks.length === 0 &&
              p1ConsoleLeaks.length === 0 &&
              p2ConsoleLeaks.length === 0;
            return {
              mode,
              ok,
              preconditionOk,
              settlementComplete,
              journalCheck,
              stateBefore,
              stateAfter,
              stateChanged,
              gcSeesHidden,
              p1WireCheck,
              p2WireCheck,
              p1SurfaceLeaks,
              p2SurfaceLeaks,
              p1ConsoleLeaks,
              p2ConsoleLeaks
            };
          } finally {
            await clearForcedD20(gcPage).catch(() => {});
          }
        };

        const cases = {
          moved: await runBlastCase({ mode: "moved" }),
          damaged: await runBlastCase({ mode: "damaged" }),
          stoppedByCover: await runBlastCase({ mode: "stopped-by-cover", requireZeroFrames: true }),
          savedNoChange: await runBlastCase({ mode: "saved-no-change", requireZeroFrames: true })
        };

        const privacyFailedModes = Object.entries(cases)
          .filter(
            ([, c]) =>
              !c.p1WireCheck?.pass ||
              !c.p2WireCheck?.pass ||
              (c.p1SurfaceLeaks?.length ?? 0) > 0 ||
              (c.p2SurfaceLeaks?.length ?? 0) > 0 ||
              (c.p1ConsoleLeaks?.length ?? 0) > 0 ||
              (c.p2ConsoleLeaks?.length ?? 0) > 0
          )
          .map(([k]) => k);
        const preconditionFailedModes = Object.entries(cases)
          .filter(([k, c]) => !c.ok && !privacyFailedModes.includes(k))
          .map(([k]) => k);
        const reasonParts = [];
        if (privacyFailedModes.length) reasonParts.push(`Privacy leak in case(s): ${privacyFailedModes.join(", ")}.`);
        if (preconditionFailedModes.length)
          reasonParts.push(`Precondition failed (0 privacy leaks) in case(s): ${preconditionFailedModes.join(", ")}.`);
        return {
          status: reasonParts.length === 0 ? "pass" : "fail",
          reason: reasonParts.join(" "),
          evidence: {
            negativeControlCaughtTaintedLock: !negResult.pass,
            hiddenBlastCanary,
            hiddenTokId,
            blastWeaponName: init.blastWeaponName,
            privacyFailedModes,
            preconditionFailedModes,
            cases
          }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, tId, wId, fId, mIds }) => {
              const g = globalThis.game;
              if (tId) await g.scenes.get(fx.scenes.tactical)?.deleteEmbeddedDocuments("Token", [tId]);
              if (wId) await g.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [wId]);
              if (fId) await g.actors.get(fx.npcs.special)?.deleteEmbeddedDocuments("Item", [fId]);
              const visibleTok = [...(g.scenes.get(fx.scenes.tactical)?.tokens ?? [])].find(
                t => t.actorId === fx.npcs.special && t.x < 1000
              );
              if (visibleTok) await visibleTok.update({ x: 800, y: 600, elevation: 15 });
              for (const id of mIds) await g.messages.get(id)?.delete?.();
            },
            { fx: fixtures, tId: hiddenTokId, wId: blastWeaponId, fId: flashWeaponId, mIds: createdMsgIds }
          )
          .catch(() => {});
        await leadResetPreserveError(async () => resetFixtureHealth(gcPage, fixtures));
      }
    }
  );

  // 7. Unseen flanker privacy WITH PAIRED POSITIVE CONTROL:
  //    First verify visible flanker IS auto-counted in Player1's attack dialog,
  //    then hide the flanker, verify NOT counted, submit real attack + resolve, and scan ALL frames/card/outcome/console!
  await runCheck(
    report,
    only,
    {
      id: "g2-unseen-flanker-privacy",
      title: "Unseen flanker is never disclosed or counted (paired with visible-flanker positive control)"
    },
    async () => {
      const flankerCanary = `SC2_CANARY_UNSEEN_FLANKER_${Date.now()}`;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      let flankerTokId;
      let attackMsgId = null;
      let origState = null;
      let createdMeleeId = null;

      try {
        // Capture original combat round/turn and token states before mutating so finally restores exact originals.
        origState = await gcPage.evaluate(fx => {
          const g = globalThis.game;
          const scene = g.scenes.get(fx.scenes.tactical);
          const combat = g.combats.get(fx.combatId);
          const p1Tok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.p1SampleId);
          const targetTok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.npcs.special && t.x < 1000);
          const partnerTok = [...(scene?.tokens ?? [])].find(t => t.actorId === fx.npcs.partner);
          return {
            combatRound: combat?.round ?? null,
            combatTurn: combat?.turn ?? null,
            p1: p1Tok ? { id: p1Tok.id, x: p1Tok.x, y: p1Tok.y, elevation: p1Tok.elevation } : null,
            target: targetTok
              ? { id: targetTok.id, x: targetTok.x, y: targetTok.y, elevation: targetTok.elevation }
              : null,
            partner: partnerTok
              ? {
                  id: partnerTok.id,
                  name: partnerTok.name,
                  x: partnerTok.x,
                  y: partnerTok.y,
                  elevation: partnerTok.elevation,
                  hidden: Boolean(partnerTok.hidden)
                }
              : null
          };
        }, fixtures);

        // Advance combat to Round 2 (stepping real turns) so neither attacker nor Bracken is flat-footed
        // (flat-footed is in NON_ENGAGING_CONDITIONS and prevents flanking), then place Player1's agent
        // on the active turn so the real attack options dialog (not the off-turn guard) opens.
        await gcPage.evaluate(async fx => {
          const combat = globalThis.game.combats.get(fx.combatId);
          if (combat && combat.round < 2) {
            const total = combat.turns.length;
            for (let i = 0; i < total + 2; i++) {
              if (combat.round >= 2) break;
              await combat.nextTurn();
            }
          }
          if (combat) {
            const p1Idx = combat.turns.findIndex(c => c.actorId === fx.p1SampleId);
            if (p1Idx >= 0 && combat.turn !== p1Idx) {
              await combat.update({ turn: p1Idx });
            }
          }
        }, fixtures);
        await gcPage.waitForTimeout(400);

        // Move Player1's token adjacent to Special Viper Operative A (at 800,600) -> Player1 at (700,600),
        // and move Bracken (Animal Partner, friendly, melee Bite II equipped) to (900,600) — INITIALLY VISIBLE!
        const setup = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const p1Tok = [...scene.tokens].find(t => t.actorId === fx.p1SampleId);
            if (p1Tok) await p1Tok.update({ x: 700, y: 600, elevation: 0 });
            const targetTok = [...scene.tokens].find(t => t.actorId === fx.npcs.special && t.x < 1000);
            if (targetTok) await targetTok.update({ x: 800, y: 600, elevation: 0 });

            const partnerTok = [...scene.tokens].find(t => t.actorId === fx.npcs.partner);
            if (partnerTok) {
              await partnerTok.update({ name: canary, x: 900, y: 600, elevation: 0, hidden: false });
            }
            const p1Actor = g.actors.get(fx.p1SampleId);
            const existingMelee = p1Actor?.items?.find(
              i =>
                i.type === "weapon" &&
                ["blunt", "edged", "unarmed"].includes(String(i.system?.proficiency ?? "").toLowerCase())
            );
            let meleeWeaponId = existingMelee?.id ?? null;
            let newMeleeId = null;
            if (!meleeWeaponId && p1Actor) {
              const [created] = await p1Actor.createEmbeddedDocuments("Item", [
                {
                  name: "Tactical Combat Knife",
                  type: "weapon",
                  system: {
                    proficiency: "edged",
                    damage: "1d4",
                    threat: 19,
                    error: 1,
                    rangeIncrement: 0,
                    equipped: true
                  }
                }
              ]);
              meleeWeaponId = created?.id ?? null;
              newMeleeId = meleeWeaponId;
            }
            return { flankerTokId: partnerTok?.id ?? null, meleeWeaponId, createdMeleeId: newMeleeId };
          },
          { fx: fixtures, canary: flankerCanary }
        );
        flankerTokId = setup.flankerTokId;
        const meleeWeaponId = setup.meleeWeaponId;
        createdMeleeId = setup.createdMeleeId;

        const openAttackDialogOnP1 = async () => {
          await closeOpenWindows(player1Page);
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
          // Click the specific melee weapon's Attack button by item ID (flanking applies to melee attacks!).
          const meleeBtn = player1Page
            .locator(
              `.spycraft2.sheet.agent .dashboard-weapons [data-item-id="${meleeWeaponId}"] [data-action="rollAttack"]`
            )
            .first();
          await meleeBtn.click({ timeout: 5000 });
          await player1Page
            .locator("dialog[open], .application.dialog")
            .first()
            .waitFor({ state: "visible", timeout: 4000 })
            .catch(() => {});
          await player1Page.waitForTimeout(300);
          return player1Page.evaluate(async fx => {
            const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
            if (!dlg) return { opened: false };
            for (const details of dlg.querySelectorAll("details")) details.open = true;
            const flankInput = dlg.querySelector('input[name="targetFlanked"]');
            const dialogText = dlg.innerText ?? "";
            const targetOptions = [...dlg.querySelectorAll("select option")].map(o => o.textContent.trim());
            let mapDiag = null;
            try {
              const { measureAttack } = await import("/systems/spycraft2/module/apps/map.mjs");
              const attacker = globalThis.game.actors.get(fx.p1SampleId);
              mapDiag = measureAttack(attacker, { melee: true });
            } catch {}
            return {
              opened: true,
              hasFlankInput: Boolean(flankInput),
              flankInputChecked: Boolean(flankInput?.checked),
              mapFlanked: Boolean(mapDiag?.flanked),
              mapDiag,
              targetOptions,
              dialogText
            };
          }, fixtures);
        };

        // 1) Paired POSITIVE CONTROL: with flanker VISIBLE, targetFlanked checkbox MUST exist and be checked,
        //    AND measureAttack().flanked MUST independently be true!
        await player1Page.waitForTimeout(500);
        const visibleDialog = await openAttackDialogOnP1();
        await closeOpenWindows(player1Page);

        if (
          !visibleDialog.opened ||
          !visibleDialog.hasFlankInput ||
          !visibleDialog.flankInputChecked ||
          !visibleDialog.mapFlanked
        ) {
          return {
            status: "fail",
            reason: `Paired positive control failed: visible flanker was NOT auto-checked on targetFlanked (${JSON.stringify({ opened: visibleDialog.opened, hasFlankInput: visibleDialog.hasFlankInput, flankInputChecked: visibleDialog.flankInputChecked, mapFlanked: visibleDialog.mapFlanked })}).`,
            evidence: { visibleDialog }
          };
        }

        // 2) UNSEEN TEST: apply `invisible` status & hide token so Player1 cannot see the flanker,
        //    mark fresh wire/console baseline, open dialog, submit & resolve!
        const m1Hidden = player1Wire.mark();
        const m2Hidden = player2Wire.mark();
        const c1Hidden = player1Client.markConsole();
        const c2Hidden = player2Client.markConsole();

        await gcPage.evaluate(
          async ({ fx, tId }) => {
            const partnerActor = globalThis.game.actors.get(fx.npcs.partner);
            if (partnerActor && !partnerActor.statuses?.has?.("invisible")) {
              await partnerActor.toggleStatusEffect("invisible", { active: true });
            }
            await globalThis.game.scenes
              .get(fx.scenes.tactical)
              ?.updateEmbeddedDocuments("Token", [{ _id: tId, hidden: true }]);
          },
          { fx: fixtures, tId: flankerTokId }
        );
        await player1Page.waitForTimeout(500);

        const beforeIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
        const hiddenDialog = await openAttackDialogOnP1();
        if (!hiddenDialog.opened) {
          return {
            status: "fail",
            reason: "Precondition not observed: Player1's attack dialog did not open (hidden pass)."
          };
        }

        // Submit the real attack roll, poll for the posted attack card, click Resolve,
        // and require attackResolution to be populated before scanning.
        await player1Page
          .locator('dialog[open] footer button[type="submit"], dialog[open] footer button.sc2-primary-action')
          .first()
          .click({ timeout: 5000 });
        const postedAttack = await gcPage
          .waitForFunction(
            prev => {
              const prevSet = new Set(prev);
              return [...globalThis.game.messages.values()].some(
                m => !prevSet.has(m.id) && m.flags?.spycraft2?.checkKind === "attack"
              );
            },
            beforeIds,
            { timeout: 8000 }
          )
          .then(() => true)
          .catch(() => false);
        await closeOpenWindows(player1Page);

        attackMsgId = postedAttack
          ? await gcPage.evaluate(prev => {
              const prevSet = new Set(prev);
              const created = [...globalThis.game.messages.values()]
                .reverse()
                .find(m => !prevSet.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
              return created?.id ?? null;
            }, beforeIds)
          : null;

        if (!attackMsgId) {
          return {
            status: "fail",
            reason: "Precondition not observed: unseen-flanker attack did not post a chat message.",
            evidence: { hiddenDialog }
          };
        }

        const coverSel = gcPage
          .locator(`.chat-message[data-message-id="${attackMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await coverSel.count()) > 0) {
          await coverSel.selectOption({ label: "No cover" }).catch(() => {});
        }
        const resolveBtn = gcPage
          .locator(`.chat-message[data-message-id="${attackMsgId}"] .sc2-primary-action`)
          .first();
        const resolveVisible = await resolveBtn
          .waitFor({ state: "visible", timeout: 6000 })
          .then(() => true)
          .catch(() => false);
        if (!resolveVisible) {
          return {
            status: "fail",
            reason: "Precondition not observed: Resolve control missing on unseen-flanker attack card.",
            evidence: { attackMsgId, hiddenDialog }
          };
        }
        await resolveBtn.scrollIntoViewIfNeeded().catch(() => {});
        await resolveBtn.click({ timeout: 5000 });
        const resolvedAttack = await gcPage
          .waitForFunction(
            id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
            attackMsgId,
            {
              timeout: 8000
            }
          )
          .then(() => true)
          .catch(() => false);
        if (!resolvedAttack) {
          return {
            status: "fail",
            reason: "Precondition not observed: unseen-flanker attack did not populate attackResolution after Resolve.",
            evidence: { attackMsgId, hiddenDialog }
          };
        }
        await player1Page.waitForTimeout(500);
        await player2Page.waitForTimeout(500);

        const secrets = [{ label: "UnseenFlankerCanary", value: flankerCanary }];
        const excludedCoreKeys = ["modifyDocument:Token", "modifyDocument:ActiveEffect"];
        const p1Scan = scanClientForLeaks({
          frames: player1Wire.sliceSince(m1Hidden),
          excludedCoreKeys,
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1Hidden),
          secrets
        });
        const p2Scan = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2Hidden),
          excludedCoreKeys,
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2Hidden),
          secrets
        });
        const dialogLeaks = scanForForbiddenSecrets(hiddenDialog, secrets);

        const totalLeaks = p1Scan.totalLeaks + p2Scan.totalLeaks + dialogLeaks.length;
        const ok =
          totalLeaks === 0 && hiddenDialog.hasFlankInput && !hiddenDialog.flankInputChecked && !hiddenDialog.mapFlanked;
        return {
          status: ok ? "pass" : "fail",
          reason: ok
            ? ""
            : `Unseen flanker disclosed or targetFlanked missing (hasFlankInput=${hiddenDialog.hasFlankInput}, flankInputChecked=${hiddenDialog.flankInputChecked}, mapFlanked=${hiddenDialog.mapFlanked}, totalLeaks=${totalLeaks}).`,
          evidence: {
            flankerCanary,
            visiblePositiveControl: {
              hasFlankInput: visibleDialog.hasFlankInput,
              flankInputChecked: visibleDialog.flankInputChecked,
              mapFlanked: visibleDialog.mapFlanked
            },
            hiddenDialogState: {
              hasFlankInput: hiddenDialog.hasFlankInput,
              flankInputChecked: hiddenDialog.flankInputChecked,
              mapFlanked: hiddenDialog.mapFlanked
            },
            attackMsgId,
            dialogLeaks,
            p1Scan,
            p2Scan,
            totalFramesBeforeHide: player1Wire.sliceSince(m1).length + player2Wire.sliceSince(m2).length,
            totalConsoleBeforeHide: player1Client.consoleSince(c1).length + player2Client.consoleSince(c2).length
          }
        };
      } finally {
        await closeOpenWindows(player1Page).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, orig, mId, wId }) => {
              const g = globalThis.game;
              const scene = g.scenes.get(fx.scenes.tactical);
              if (wId) {
                await g.actors
                  .get(fx.p1SampleId)
                  ?.deleteEmbeddedDocuments("Item", [wId])
                  .catch(() => {});
              }
              const partnerActor = g.actors.get(fx.npcs.partner);
              if (partnerActor?.statuses?.has?.("invisible")) {
                await partnerActor.toggleStatusEffect("invisible", { active: false });
              }
              const tokUpdates = [];
              if (orig?.partner) {
                tokUpdates.push({
                  _id: orig.partner.id,
                  name: orig.partner.name,
                  x: orig.partner.x,
                  y: orig.partner.y,
                  elevation: orig.partner.elevation,
                  hidden: orig.partner.hidden
                });
              }
              if (orig?.p1) {
                tokUpdates.push({
                  _id: orig.p1.id,
                  x: orig.p1.x,
                  y: orig.p1.y,
                  elevation: orig.p1.elevation
                });
              }
              if (orig?.target) {
                tokUpdates.push({
                  _id: orig.target.id,
                  x: orig.target.x,
                  y: orig.target.y,
                  elevation: orig.target.elevation
                });
              }
              if (tokUpdates.length) {
                await scene?.updateEmbeddedDocuments("Token", tokUpdates, { animate: false, teleport: true });
              }
              if (mId) await g.messages.get(mId)?.delete?.();
              const combat = g.combats.get(fx.combatId);
              if (combat && Number.isInteger(orig?.combatRound) && Number.isInteger(orig?.combatTurn)) {
                await combat.update({ round: orig.combatRound, turn: orig.combatTurn });
              }
            },
            { fx: fixtures, orig: origState, mId: attackMsgId, wId: createdMeleeId }
          )
          .catch(() => {});
        await leadResetPreserveError(async () => resetFixtureHealth(gcPage, fixtures));
      }
    }
  );

  // 7. Hidden single-attack target privacy (#851 / PR #853 + #857):
  //    Public AND GM-only single attacks against a GC-hidden NPC, through Resolve, damage,
  //    damage save, and Undo. Scans both players' chat DOM, message documents, console, and
  //    raw wire frames for the hidden NPC's unique canary name.
  await runCheck(
    report,
    only,
    {
      id: "g2-hidden-single-attack-privacy",
      title: "Hidden single-attack target name never leaks across public/GM rolls, Resolve, damage, save, or Undo"
    },
    async () => {
      const hiddenNameCanary = `SC2_CANARY_HIDDEN_SINGLE_${Date.now()}`;
      let hiddenTokId = null;
      let origSingle = null;
      const createdMsgIds = [];

      try {
        await closeOpenWindows(gcPage);
        await closeOpenWindows(player1Page);
        await closeOpenWindows(player2Page);

        // Prepare GC-hidden unlinked NPC with unique canary name and low defense so attacks hit reliably.
        const prep = await gcPage.evaluate(
          async ({ fx, canary }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            if (!tok) return { ok: false, reason: "Missing ungradedStandard token." };
            const combat = g.combats.get(fx.combatId);
            const comb = [...(combat?.combatants ?? [])].find(c => c.tokenId === tok.id);
            const prev = {
              tokName: tok.name,
              actorName: tok.actor.name,
              tokHidden: Boolean(tok.hidden),
              combHidden: comb ? Boolean(comb.hidden) : null,
              rollMode: g.settings.get("core", "rollMode"),
              defenseMisc: Number(tok.actor.system?.defense?.misc ?? 0),
              damageTrack: {
                accumulated: Number(tok.actor.system?.damageTrack?.accumulated ?? 0),
                failures: Number(tok.actor.system?.damageTrack?.failures ?? 0),
                state: tok.actor.system?.damageTrack?.state ?? "active"
              }
            };
            await tok.update({ name: canary, hidden: true });
            await tok.actor.update({
              name: canary,
              "system.defense.misc": -15,
              "system.damageTrack.accumulated": 0,
              "system.damageTrack.failures": 0,
              "system.damageTrack.state": "active"
            });
            if (comb && !comb.hidden) await comb.update({ hidden: true });
            return {
              ok: true,
              tokId: tok.id,
              prev
            };
          },
          { fx: fixtures, canary: hiddenNameCanary }
        );
        if (!prep.ok) return { status: "fail", reason: prep.reason };
        hiddenTokId = prep.tokId;
        origSingle = prep.prev;

        // Wait for rename/hide replication to settle BEFORE starting wire/console marks.
        await gcPage.waitForTimeout(500);
        await player1Page.waitForTimeout(400);
        await player2Page.waitForTimeout(400);

        const m1 = player1Wire.mark();
        const m2 = player2Wire.mark();
        const c1 = player1Client.markConsole();
        const c2 = player2Client.markConsole();

        const runSingleAttackPass = async rollMode => {
          const passIds = [];
          await gcPage.evaluate(async mode => {
            await globalThis.game.settings.set("core", "rollMode", mode);
          }, rollMode);
          await gcPage.waitForTimeout(200);

          const before = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);

          // 1 & 2. Roll real attack against the GC-hidden NPC with forced d20=15 (guaranteed hit, zero retries) and Resolve.
          await setForcedD20(gcPage, 15);
          let atkMsgId;
          try {
            atkMsgId = await gcPage.evaluate(
              async ({ fx, tId }) => {
                const g = globalThis.game;
                const attacker = g.actors.get(fx.npcs.special);
                const weapon =
                  attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
                  attacker.items.find(i => i.type === "weapon");
                const scene = g.scenes.get(fx.scenes.tactical);
                const tok = scene.tokens.get(tId);
                const placeable = globalThis.canvas.tokens.placeables.find(p => p.id === tId);
                if (placeable) placeable.setTarget(true, { user: g.user, releaseOthers: true });
                const prev = new Set([...g.messages.keys()]);
                void attacker.rollAttack(weapon, {
                  target: tok.uuid,
                  targetActorUuid: tok.actor.uuid,
                  situationalModifier: 25
                });
                let submitted = false;
                for (let i = 0; i < 35; i++) {
                  await new Promise(r => setTimeout(r, 150));
                  if (!submitted) {
                    const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
                    if (dlg) {
                      const btn = dlg.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
                      if (btn) {
                        btn.click();
                        submitted = true;
                      }
                    }
                  }
                  const m = [...g.messages.values()]
                    .reverse()
                    .find(x => !prev.has(x.id) && x.flags?.spycraft2?.checkKind === "attack");
                  if (m) return m.id;
                }
                return null;
              },
              { fx: fixtures, tId: hiddenTokId }
            );
          } finally {
            await clearForcedD20(gcPage).catch(() => {});
          }
          if (!atkMsgId) return { ok: false, rollMode, reason: `Attack card did not post (${rollMode}).` };
          passIds.push(atkMsgId);
          await gcPage.waitForTimeout(450);

          const coverSel = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
            .first();
          if ((await coverSel.count()) > 0) await coverSel.selectOption({ label: "No cover" }).catch(() => {});
          const resolveBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
            .first();
          const resolveVisible = await resolveBtn
            .waitFor({ state: "visible", timeout: 6000 })
            .then(() => true)
            .catch(() => false);
          if (!resolveVisible) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Resolve button missing on hidden single-attack card (${rollMode}).`
            };
          }
          await resolveBtn.scrollIntoViewIfNeeded().catch(() => {});
          await resolveBtn.click({ timeout: 5000 });
          const resolved = await gcPage
            .waitForFunction(
              id => Boolean(globalThis.game.messages.get(id)?.flags?.spycraft2?.attackResolution),
              atkMsgId,
              { timeout: 6000 }
            )
            .then(() => true)
            .catch(() => false);
          if (!resolved) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: attackResolution not populated after Resolve (${rollMode}).`
            };
          }
          await gcPage.waitForTimeout(250);
          const resState = await gcPage.evaluate(id => {
            const m = globalThis.game.messages.get(id);
            return {
              hit: Boolean(m?.flags?.spycraft2?.attackResolution?.hit),
              die: m?.rolls?.[0]?.dice?.[0]?.total ?? null
            };
          }, atkMsgId);
          const hit = resState.hit;
          if (!hit) {
            return { ok: false, rollMode, reason: `Forced d20=15 attack did not hit (${rollMode}).`, resState };
          }

          // 3. Roll damage from resolved attack card
          const beforeDmg = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
          const dmgBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${atkMsgId}"] button`)
            .filter({ hasText: /Roll.*damage|Roll \d/i })
            .first();
          const dmgBtnVisible = await dmgBtn
            .waitFor({ state: "visible", timeout: 6000 })
            .then(() => true)
            .catch(() => false);
          if (!dmgBtnVisible) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Roll damage button missing on resolved card (${rollMode}).`
            };
          }
          await dmgBtn.scrollIntoViewIfNeeded().catch(() => {});
          await dmgBtn.click({ timeout: 5000 });
          const dlgBtn = gcPage
            .locator(
              'dialog[open]:last-of-type footer button[data-action="ok"], dialog[open]:last-of-type footer button[data-action="roll"], dialog[open]:last-of-type footer button.sc2-primary-action, dialog[open]:last-of-type footer button[type="submit"]:not([data-action="cancel"])'
            )
            .first();
          await Promise.race([
            dlgBtn.waitFor({ state: "visible", timeout: 2000 }).catch(() => {}),
            gcPage
              .waitForFunction(
                prev => {
                  const s = new Set(prev);
                  return [...globalThis.game.messages.values()].some(
                    m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
                  );
                },
                beforeDmg,
                { timeout: 2000 }
              )
              .catch(() => {})
          ]);
          if ((await dlgBtn.count()) > 0 && (await dlgBtn.isVisible().catch(() => false))) {
            await dlgBtn.click({ timeout: 5000 });
          }
          await gcPage
            .waitForFunction(
              prev => {
                const s = new Set(prev);
                return [...globalThis.game.messages.values()].some(
                  m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage"
                );
              },
              beforeDmg,
              { timeout: 8000 }
            )
            .catch(() => {});
          const dmgMsgId = await gcPage.evaluate(prev => {
            const s = new Set(prev);
            return (
              [...globalThis.game.messages.values()]
                .reverse()
                .find(m => !s.has(m.id) && m.flags?.spycraft2?.checkKind === "damage")?.id ?? null
            );
          }, beforeDmg);
          if (!dmgMsgId) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: damage card did not post (${rollMode}).`
            };
          }
          passIds.push(dmgMsgId);

          // 4. Apply damage (triggers Damage Save flow for Standard NPC) and verify save document evidence
          const beforeTrack = await gcPage.evaluate(
            ({ fx, tId }) => {
              const t = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId)?.actor?.system?.damageTrack;
              return {
                accumulated: Number(t?.accumulated ?? 0),
                failures: Number(t?.failures ?? 0),
                state: String(t?.state ?? "active")
              };
            },
            { fx: fixtures, tId: hiddenTokId }
          );
          const beforeApplyIds = await gcPage.evaluate(() => [...globalThis.game.messages.keys()]);
          const applyBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${dmgMsgId}"] button`)
            .filter({ hasText: /Apply|Damage save/i })
            .first();
          const applyVisible = await applyBtn
            .waitFor({ state: "visible", timeout: 6000 })
            .then(() => true)
            .catch(() => false);
          if (!applyVisible) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Apply/Damage save button missing on damage card (${rollMode}).`
            };
          }
          await setForcedD20(gcPage, 2);
          try {
            await applyBtn.scrollIntoViewIfNeeded().catch(() => {});
            await applyBtn.click({ timeout: 5000 });
            await gcPage
              .waitForFunction(
                prev => {
                  const s = new Set(prev);
                  return [...globalThis.game.messages.values()].some(m => !s.has(m.id) && m.flags?.spycraft2?.undo);
                },
                beforeApplyIds,
                { timeout: 6000 }
              )
              .catch(() => {});
            await gcPage.waitForTimeout(300);

            // If a Damage Save follow-up button appeared, roll/settle it without swallowing click errors
            const saveBtn = gcPage
              .locator("#chat .chat-log .chat-message button")
              .filter({ hasText: /Roll Damage save|Damage save/i })
              .last();
            if ((await saveBtn.count()) > 0 && (await saveBtn.isVisible().catch(() => false))) {
              await saveBtn.scrollIntoViewIfNeeded().catch(() => {});
              await saveBtn.click({ timeout: 5000 });
              await gcPage.waitForTimeout(500);
            }
          } finally {
            await clearForcedD20(gcPage).catch(() => {});
          }

          const saveEvidence = await gcPage.evaluate(
            ({ fx, tId, prevIds, prior }) => {
              const prevSet = new Set(prevIds);
              const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
              const t = tok?.actor?.system?.damageTrack;
              const afterTrack = {
                accumulated: Number(t?.accumulated ?? 0),
                failures: Number(t?.failures ?? 0),
                state: String(t?.state ?? "active"),
                lastDc: Number.isFinite(Number(t?.last?.dc)) ? Number(t.last.dc) : null,
                lastTotal: Number.isFinite(Number(t?.last?.total)) ? Number(t.last.total) : null
              };
              const newMsgs = [...globalThis.game.messages.values()].filter(m => !prevSet.has(m.id));
              const hasSaveCard = newMsgs.some(m => {
                const f = m.flags?.spycraft2 ?? {};
                return (
                  f.checkKind === "save" ||
                  f.checkKind === "damageSave" ||
                  Boolean(f.damageSave) ||
                  /damage save/i.test(String(m.flavor ?? "") + " " + String(m.content ?? ""))
                );
              });
              const hasSaveResult = hasSaveCard || (afterTrack.lastDc !== null && afterTrack.lastTotal !== null);
              const trackChanged =
                hasSaveResult &&
                (afterTrack.accumulated > prior.accumulated ||
                  afterTrack.failures > prior.failures ||
                  afterTrack.state !== prior.state);
              return { afterTrack, hasSaveCard, hasSaveResult, trackChanged };
            },
            { fx: fixtures, tId: hiddenTokId, prevIds: beforeApplyIds, prior: beforeTrack }
          );
          if (!saveEvidence.trackChanged) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Damage save did not settle on target or chat documents (${rollMode}): ${JSON.stringify(saveEvidence)}.`,
              saveEvidence
            };
          }

          // 5. Undo the Undo card created during this pass and verify undo.done === true + damageTrack restored
          const undoMsgId = await gcPage.evaluate(prev => {
            const s = new Set(prev);
            return (
              [...globalThis.game.messages.values()].reverse().find(m => !s.has(m.id) && m.flags?.spycraft2?.undo)
                ?.id ?? null
            );
          }, beforeApplyIds);
          if (!undoMsgId) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: no Undo card created after applying damage (${rollMode}).`
            };
          }
          const undoBtn = gcPage
            .locator(`#chat .chat-log .chat-message[data-message-id="${undoMsgId}"] button`)
            .filter({ hasText: /Undo/i })
            .first();
          const undoVisible = await undoBtn
            .waitFor({ state: "visible", timeout: 5000 })
            .then(() => true)
            .catch(() => false);
          if (!undoVisible) {
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Undo button missing on Undo card (${rollMode}).`
            };
          }
          await undoBtn.scrollIntoViewIfNeeded().catch(() => {});
          await undoBtn.click({ timeout: 5000 });
          const undoSettled = await gcPage
            .waitForFunction(
              ({ uId, fx, tId, prior }) => {
                const msg = globalThis.game.messages.get(uId);
                const done = msg?.flags?.spycraft2?.undo?.done === true;
                const t = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId)?.actor?.system?.damageTrack;
                const restored =
                  Number(t?.accumulated ?? -1) === prior.accumulated &&
                  Number(t?.failures ?? -1) === prior.failures &&
                  String(t?.state ?? "") === prior.state;
                return done && restored;
              },
              { uId: undoMsgId, fx: fixtures, tId: hiddenTokId, prior: beforeTrack },
              { timeout: 6000 }
            )
            .then(() => true)
            .catch(() => false);
          if (!undoSettled) {
            const undoDiag = await gcPage.evaluate(
              ({ uId, fx, tId }) => ({
                undoDone: globalThis.game.messages.get(uId)?.flags?.spycraft2?.undo?.done ?? null,
                damageTrack:
                  globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId)?.actor?.system?.damageTrack ?? null
              }),
              { uId: undoMsgId, fx: fixtures, tId: hiddenTokId }
            );
            return {
              ok: false,
              rollMode,
              reason: `Precondition not observed: Undo did not complete or restore target damageTrack (${rollMode}): ${JSON.stringify(undoDiag)}.`,
              undoDiag
            };
          }
          const undoClicked = true;

          const allNewIds = await gcPage.evaluate(prev => {
            const s = new Set(prev);
            return [...globalThis.game.messages.values()].filter(m => !s.has(m.id)).map(m => m.id);
          }, before);
          createdMsgIds.push(...allNewIds);

          const gcSeesCanary = await gcPage.evaluate(
            ({ ids, canary }) => {
              const msgs = ids.map(id => globalThis.game.messages.get(id)).filter(Boolean);
              const domText = ids
                .map(id => document.querySelector(`.chat-message[data-message-id="${id}"]`)?.textContent ?? "")
                .join("\n");
              return domText.includes(canary) || JSON.stringify(msgs.map(m => m.toObject())).includes(canary);
            },
            { ids: allNewIds, canary: hiddenNameCanary }
          );

          return {
            ok: Boolean(atkMsgId && dmgMsgId && gcSeesCanary && undoClicked),
            rollMode,
            atkMsgId,
            dmgMsgId,
            undoMsgId,
            undoClicked,
            gcSeesCanary,
            messageCount: allNewIds.length
          };
        };

        const publicPass = await runSingleAttackPass("publicroll");
        // Reset hidden NPC health/damageTrack between passes so gmPass starts from a clean active target.
        await gcPage.evaluate(
          async ({ fx, tId }) => {
            const tok = globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId);
            if (!tok?.actor) return;
            await tok.actor.update({
              "system.defense.misc": -15,
              "system.damageTrack.accumulated": 0,
              "system.damageTrack.failures": 0,
              "system.damageTrack.state": "active"
            });
            const clear = [...(tok.actor.effects ?? [])]
              .filter(e => [...(e.statuses ?? [])].some(s => ["dead", "unconscious", "dying"].includes(s)))
              .map(e => e.id);
            if (clear.length) await tok.actor.deleteEmbeddedDocuments("ActiveEffect", clear);
          },
          { fx: fixtures, tId: hiddenTokId }
        );
        await gcPage.waitForTimeout(300);
        await gcPage.waitForTimeout(450);
        const gmPass = await runSingleAttackPass("gmroll");

        await player1Page.waitForTimeout(500);
        await player2Page.waitForTimeout(500);

        const secrets = [{ label: "HiddenSingleAttackCanary", value: hiddenNameCanary }];
        // Do NOT exclude ChatMessage, Setting, or Item frames; only unavoidable core Token/ActorDelta updates if any.
        const excludedCoreKeys = ["modifyDocument:Token", "modifyDocument:ActorDelta"];
        const p1Scan = scanClientForLeaks({
          frames: player1Wire.sliceSince(m1),
          excludedCoreKeys,
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1),
          secrets
        });
        const p2Scan = scanClientForLeaks({
          frames: player2Wire.sliceSince(m2),
          excludedCoreKeys,
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets
        });

        const totalLeaks = p1Scan.totalLeaks + p2Scan.totalLeaks;
        const preconditionsOk = publicPass.ok && gmPass.ok;
        const ok = preconditionsOk && totalLeaks === 0;
        return {
          status: ok ? "pass" : "fail",
          reason: !preconditionsOk
            ? `Precondition failed (${totalLeaks} privacy leak(s)): public=${publicPass.ok}, gm=${gmPass.ok}.`
            : totalLeaks > 0
              ? `Privacy leak: hidden single-attack target name appeared (${totalLeaks} hit(s) across player chat/docs/wire/console).`
              : "",
          evidence: {
            hiddenNameCanary,
            hiddenTokId,
            publicPass,
            gmPass,
            p1Scan,
            p2Scan
          }
        };
      } finally {
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, tId, prev, mIds }) => {
              const g = globalThis.game;
              if (prev?.rollMode) await g.settings.set("core", "rollMode", prev.rollMode);
              const scene = g.scenes.get(fx.scenes.tactical);
              const tok = tId ? scene?.tokens.get(tId) : null;
              if (tok && prev) {
                await tok.update({ name: prev.tokName, hidden: prev.tokHidden });
                await tok.actor.update({
                  name: prev.actorName,
                  "system.defense.misc": prev.defenseMisc,
                  "system.damageTrack.accumulated": prev.damageTrack.accumulated,
                  "system.damageTrack.failures": prev.damageTrack.failures,
                  "system.damageTrack.state": prev.damageTrack.state
                });
                const clearFx = [...(tok.actor.effects ?? [])]
                  .filter(e => [...(e.statuses ?? [])].some(s => ["dead", "unconscious", "dying"].includes(s)))
                  .map(e => e.id);
                if (clearFx.length) await tok.actor.deleteEmbeddedDocuments("ActiveEffect", clearFx);
              }
              const combat = g.combats.get(fx.combatId);
              const comb = [...(combat?.combatants ?? [])].find(c => c.tokenId === tId);
              if (comb && prev && typeof prev.combHidden === "boolean") await comb.update({ hidden: prev.combHidden });
              for (const id of new Set(mIds))
                await g.messages
                  .get(id)
                  ?.delete?.()
                  .catch(() => {});
            },
            {
              fx: fixtures,
              tId: hiddenTokId,
              prev: origSingle,
              mIds: createdMsgIds
            }
          )
          .catch(() => {});
      }
    }
  );

  // 8. Shared operation journal privacy (#859):
  //    Shared operationJournal world setting must keep neutral operation state only and never
  //    expose hidden target UUIDs, names, or private adjudication payloads to player clients.
  await runCheck(
    report,
    only,
    {
      id: "g2-operation-journal-privacy",
      title: "Shared operation journal keeps operation state only without hidden target IDs or private data (#859)"
    },
    async () => {
      const canaryName = "JournalCanaryHiddenTarget859";
      let hiddenTokId = null;
      let origName = null;
      let origHidden = false;
      let atkMsgId = null;
      const m1 = player1Wire.mark();
      const m2 = player2Wire.mark();
      const c1 = player1Client.markConsole();
      const c2 = player2Client.markConsole();
      try {
        await closeOpenWindows(gcPage);
        await setForcedD20(gcPage, 15);
        const beforeJournalCount = await gcPage.evaluate(
          () => Object.keys(globalThis.game.settings.get("spycraft2", "operationJournal")?.entries ?? {}).length
        );
        const prep = await gcPage.evaluate(
          async ({ fx, cName }) => {
            const g = globalThis.game;
            const scene = g.scenes.get(fx.scenes.tactical);
            const tok = [...scene.tokens].find(t => t.actorId === fx.npcs.ungradedStandard);
            if (!tok) return { ok: false, reason: "Missing ungradedStandard token." };
            const prevHidden = Boolean(tok.hidden);
            const prevName = tok.name;
            await tok.update({ hidden: true, name: cName });
            const attacker = g.actors.get(fx.npcs.special);
            const weapon =
              attacker.items.find(i => i.type === "weapon" && i.system?.equipped) ??
              attacker.items.find(i => i.type === "weapon");
            const prev = new Set([...g.messages.keys()]);
            void attacker.rollAttack(weapon, {
              target: tok.uuid,
              targetActorUuid: tok.actor.uuid,
              situationalModifier: 25
            });
            let msg = null;
            let submitted = false;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 120));
              if (!submitted) {
                const dlg = [...document.querySelectorAll("dialog[open], .application.dialog")].at(-1);
                const btn = dlg?.querySelector('footer button[type="submit"], footer button.sc2-primary-action');
                if (btn) {
                  btn.click();
                  submitted = true;
                }
              }
              msg = [...g.messages.values()]
                .reverse()
                .find(m => !prev.has(m.id) && m.flags?.spycraft2?.checkKind === "attack");
              if (msg) break;
            }
            return {
              ok: Boolean(msg),
              tokId: tok.id,
              tokenUuid: tok.uuid,
              actorUuid: tok.actor.uuid,
              prevHidden,
              prevName,
              atkMsgId: msg?.id ?? null
            };
          },
          { fx: fixtures, cName: canaryName }
        );
        hiddenTokId = prep.tokId ?? null;
        const hiddenActorUuid = prep.actorUuid ?? null;
        origHidden = prep.prevHidden ?? false;
        origName = prep.prevName ?? null;
        atkMsgId = prep.atkMsgId ?? null;
        if (!prep.ok || !atkMsgId) {
          return { status: "fail", reason: prep.reason ?? "Attack against hidden NPC did not post." };
        }

        const cov = gcPage
          .locator(`.chat-log .chat-message[data-message-id="${atkMsgId}"] select.sc2-inline-cover`)
          .first();
        if ((await cov.count()) > 0) await cov.selectOption({ label: "No cover" }).catch(() => {});
        const resBtn = gcPage
          .locator(`.chat-log .chat-message[data-message-id="${atkMsgId}"] .sc2-primary-action`)
          .first();
        if ((await resBtn.count()) === 0) {
          return { status: "fail", reason: "Precondition failed: Resolve button missing on hidden attack card." };
        }
        await resBtn.click({ timeout: 5000 });
        await gcPage.waitForFunction(
          id => {
            const m = globalThis.game?.messages?.get(id);
            const f = m?.flags?.spycraft2;
            return Boolean(f?.resolved || f?.attackResolution || typeof f?.successConfirmed === "boolean");
          },
          atkMsgId,
          { timeout: 8000 }
        );
        await player1Page.waitForTimeout(450);
        await player2Page.waitForTimeout(450);

        const secrets = [
          { label: "HiddenCanaryName", value: canaryName },
          { label: "HiddenTokenId", value: hiddenTokId },
          { label: "HiddenActorUuid", value: hiddenActorUuid },
          {
            label: "PrivateJournalPayloadKey",
            keyPattern: /(rollEvidence|recoveryEvidence|actorUuids|targetTokenUuid|targetActorUuid)/i
          }
        ].filter(s => s.value || s.keyPattern);

        const inspectJournal = page =>
          page.evaluate(() => {
            const j = globalThis.game.settings.get("spycraft2", "operationJournal") ?? null;
            return {
              entryCount: Object.keys(j?.entries ?? {}).length,
              raw: j
            };
          });
        // Scan EVERY captured spycraft2.operationJournal Setting create OR update on the wire
        // (Foundry Setting update frames identify the setting by `_id` without repeating `key`),
        // decoding its serialized JSON value and scanning with the full secret list.
        const journalSettingId = await gcPage.evaluate(
          () =>
            globalThis.game.settings.storage.get("world")?.find(s => s.key === "spycraft2.operationJournal")?.id ?? null
        );
        const scanOperationJournalWireFrames = frames => {
          let updatesScanned = 0;
          const leaks = [];
          for (const frame of frames) {
            if (frame.key !== "modifyDocument:Setting") continue;
            const body = Array.isArray(frame.payload) ? frame.payload[1] : null;
            const candidates = [
              ...(Array.isArray(body?.result) ? body.result : []),
              ...(Array.isArray(body?.operation?.updates) ? body.operation.updates : []),
              ...(Array.isArray(body?.operation?.data) ? body.operation.data : [])
            ];
            for (const entry of candidates) {
              const isJournal =
                entry?.key === "spycraft2.operationJournal" || (journalSettingId && entry?._id === journalSettingId);
              if (!isJournal || entry?.value === undefined) continue;
              updatesScanned += 1;
              let decoded = entry.value;
              if (typeof decoded === "string") {
                try {
                  decoded = JSON.parse(decoded);
                } catch {
                  // Keep raw string if non-JSON so value checks still inspect it.
                }
              }
              const hits = scanForForbiddenSecrets(decoded, secrets);
              if (hits.length) leaks.push({ seq: frame.seq, hits });
            }
          }
          return { updatesScanned, leaks };
        };

        const p1Frames = player1Wire.sliceSince(m1);
        const p2Frames = player2Wire.sliceSince(m2);
        const p1JournalWire = scanOperationJournalWireFrames(p1Frames);
        const p2JournalWire = scanOperationJournalWireFrames(p2Frames);

        const [p1Journal, p2Journal] = await Promise.all([inspectJournal(player1Page), inspectJournal(player2Page)]);
        const p1Hits = scanForForbiddenSecrets(p1Journal.raw, secrets);
        const p2Hits = scanForForbiddenSecrets(p2Journal.raw, secrets);
        const p1Scan = scanClientForLeaks({
          frames: p1Frames,
          excludedCoreKeys: ["modifyDocument:Token", "modifyDocument:ActorDelta"],
          surface: await capturePlayerSurface(player1Page),
          consoleEntries: player1Client.consoleSince(c1),
          secrets: [{ label: "HiddenCanaryName", value: canaryName }]
        });
        const p2Scan = scanClientForLeaks({
          frames: p2Frames,
          excludedCoreKeys: ["modifyDocument:Token", "modifyDocument:ActorDelta"],
          surface: await capturePlayerSurface(player2Page),
          consoleEntries: player2Client.consoleSince(c2),
          secrets: [{ label: "HiddenCanaryName", value: canaryName }]
        });
        const wireJournalLeakCount = p1JournalWire.leaks.length + p2JournalWire.leaks.length;
        const totalLeaks = p1Hits.length + p2Hits.length + wireJournalLeakCount + p1Scan.totalLeaks + p2Scan.totalLeaks;
        const journalRecorded =
          p1Journal.entryCount > beforeJournalCount &&
          p2Journal.entryCount > beforeJournalCount &&
          p1JournalWire.updatesScanned > 0 &&
          p2JournalWire.updatesScanned > 0;
        const ok = journalRecorded && totalLeaks === 0;

        return {
          status: ok ? "pass" : "fail",
          reason: !journalRecorded
            ? `Precondition not observed: operationJournal did not record a wire-replicated entry after Resolve (before=${beforeJournalCount}, p1Entries=${p1Journal.entryCount}, p2Entries=${p2Journal.entryCount}, p1WireUpdates=${p1JournalWire.updatesScanned}, p2WireUpdates=${p2JournalWire.updatesScanned}).`
            : totalLeaks === 0
              ? ""
              : `Shared operationJournal or player wire/surface exposed hidden target data (finalJournal=${p1Hits.length + p2Hits.length}, wireJournalUpdates=${wireJournalLeakCount}, wireOther=${p1Scan.totalLeaks + p2Scan.totalLeaks}).`,
          evidence: {
            hiddenTokId,
            beforeJournalCount,
            p1EntryCount: p1Journal.entryCount,
            p2EntryCount: p2Journal.entryCount,
            p1JournalWire,
            p2JournalWire,
            p1LeakCount: p1Hits.length,
            p2LeakCount: p2Hits.length,
            p1Scan,
            p2Scan
          }
        };
      } finally {
        await clearForcedD20(gcPage).catch(() => {});
        await closeOpenWindows(gcPage).catch(() => {});
        await gcPage
          .evaluate(
            async ({ fx, tId, prevName, prevHidden, mId }) => {
              if (mId)
                await globalThis.game.messages
                  .get(mId)
                  ?.delete?.()
                  .catch(() => {});
              const tok = tId ? globalThis.game.scenes.get(fx.scenes.tactical)?.tokens.get(tId) : null;
              if (tok && prevName !== null) await tok.update({ name: prevName, hidden: prevHidden });
            },
            { fx: fixtures, tId: hiddenTokId, prevName: origName, prevHidden: origHidden, mId: atkMsgId }
          )
          .catch(() => {});
      }
    }
  );
}
