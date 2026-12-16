/**
 * Live-API World Seeder for Mode B2 & Real-GPU Benchmarks.
 * Boots a clean disposable Foundry v14 instance once, seeds users, linked L20 agents
 * (multi-phase ActiveEffects, drained states, items, rich text), unlinked synthetic
 * ActorDelta NPC tokens on a walled/lit scene, a started 12-combatant combat,
 * 200 persisted ChatMessages with rich flags.spycraft2 payloads, GC mission objectives,
 * and saves a clean stopped world snapshot (<dataDir>/Data/snapshots/<worldId>).
 */
import { chromium } from "@playwright/test";

import { buildFixtureBundle } from "../bench/fixtures.mjs";
import {
  BENCH_PROBE_MODULE_ID,
  createFoundryClientContext,
  DEFAULT_WORLD_ID,
  ensureFoundryLicense,
  ensureWorldManifest,
  expectedSnapshotMeta,
  joinWorldAsUser,
  launchChromiumForFoundry,
  removeDirWithRetry,
  saveWorldSnapshot,
  stageBenchProbe,
  stageSystem,
  startFoundryServer
} from "./foundry-harness.mjs";

function cleanItemForCreate(item, idx) {
  const copy = structuredClone(item);
  delete copy._id;
  delete copy.id;
  if (!copy.name) copy.name = `Item ${idx + 1}`;
  return copy;
}

function buildSeedPayload() {
  const fx = buildFixtureBundle();
  const baseAgent = fx["agent-l20-stress"];
  const npcSpecial = fx["npc-special-stress"];
  const chatLog = fx["chat-log-200"];

  const agentTemplates = [];
  for (let i = 0; i < 4; i++) {
    const clone = structuredClone(baseAgent);
    const items = (clone.items ?? []).map(cleanItemForCreate);
    const system = structuredClone(clone.system ?? {});
    const flags = structuredClone(clone.flags ?? {});
    if (flags.spycraft2) delete flags.spycraft2.drained;
    const label = `Bench Agent ${i + 1}`;
    system.biography = [
      `<p>${label} dossier: field operative note with [[/r 1d6]] and reference.</p>`,
      "<p>Secondary evaluation block covering tactical gear and alertness metrics.</p>"
    ].join("");
    const effects = [
      {
        name: "Tactical Cover",
        icon: "icons/svg/shield.svg",
        disabled: false,
        changes: [{ key: "system.misc.defense", mode: 2, value: "2", priority: 20 }]
      },
      {
        name: "Fatigued State",
        icon: "icons/svg/downgrade.svg",
        disabled: false,
        changes: [{ key: "system.misc.fort", mode: 2, value: "-1", priority: 20 }]
      }
    ];
    agentTemplates.push({
      name: label,
      type: "agent",
      img: "icons/svg/mystery-man.svg",
      system,
      flags,
      items,
      effects
    });
  }

  const npcSystem = structuredClone(npcSpecial.system ?? {});
  npcSystem.biography = "<p>Bench NPC operative summary with [[/r 1d8]] check.</p>";
  const npcTemplate = {
    name: "Bench NPC Template",
    type: "npc",
    img: "icons/svg/skull.svg",
    system: npcSystem,
    items: (npcSpecial.items ?? []).slice(0, 20).map(cleanItemForCreate),
    effects: []
  };

  return {
    agentTemplates,
    npcTemplate,
    chatMessages: chatLog.map(m => ({
      content: m.content ?? "<p>Benchmark check</p>",
      flavor: m.flavor ?? "",
      rolls: m.rolls ?? [],
      flags: structuredClone(m.flags ?? {})
    }))
  };
}

/** Seed a clean spycraft2-bench world via live Foundry APIs and create its snapshot. */
export async function seedBenchmarkWorld({
  repoRoot,
  foundryAppPath,
  dataDir,
  worldId = DEFAULT_WORLD_ID,
  licenseSourcePath = null,
  headless = true
}) {
  ensureFoundryLicense({ dataDir, licenseSourcePath });
  await removeDirWithRetry(`${dataDir}/Data/worlds/${worldId}`);
  await removeDirWithRetry(`${dataDir}/Data/worlds/${worldId}.snapshot`);

  await stageSystem({ repoRoot, dataDir, mode: "dev" });
  await stageBenchProbe({ repoRoot, dataDir });
  ensureWorldManifest({ repoRoot, dataDir, foundryAppPath, worldId });

  const seedPayload = buildSeedPayload();
  let server = null;
  let browser = null;

  try {
    server = await startFoundryServer({ foundryAppPath, dataDir, worldId });
    browser = await launchChromiumForFoundry(chromium, { headed: !headless, gpu: false });

    const { context, page } = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: true
    });

    // Step 1: Join as initial Gamemaster, enable the local bench probe module, rename user to GC, and create Player1.
    await joinWorldAsUser(page, { baseUrl: server.url, username: "Gamemaster" });

    const setupResult = await page.evaluate(
      async ({ payload, probeId }) => {
        const g = globalThis.game;
        const UserCtor = globalThis.User;
        const ActorCtor = globalThis.Actor;
        const SceneCtor = globalThis.Scene;
        const CombatCtor = globalThis.Combat;
        const ChatCtor = globalThis.ChatMessage;
        const C = globalThis.CONST;

        // Enable local-only instrumentation module in world settings before creating snapshot.
        const currentMods = g.settings.get("core", "moduleConfiguration") ?? {};
        await g.settings.set("core", "moduleConfiguration", { ...currentMods, [probeId]: true });

        if (g.user.name !== "GC") await g.user.update({ name: "GC" });

        let playerUser = g.users.find(u => u.name === "Player1");
        if (!playerUser) {
          playerUser = await UserCtor.create({
            name: "Player1",
            role: C?.USER_ROLES?.PLAYER ?? 1
          });
        }

        const ownershipOwner = {
          default: C?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2,
          [g.user.id]: C?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3,
          [playerUser.id]: C?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3
        };
        const ownershipObserver = {
          default: C?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2,
          [g.user.id]: C?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3,
          [playerUser.id]: C?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2
        };

        const agentsData = payload.agentTemplates.map((tpl, idx) => ({
          ...tpl,
          ownership: idx === 0 ? ownershipOwner : ownershipObserver
        }));
        const createdAgents = await ActorCtor.createDocuments(agentsData);
        const { drainedApplicationPlan, drainedChoiceRows } =
          await import("/systems/spycraft2/module/rules/drained.mjs");
        for (let idx = 0; idx < createdAgents.length; idx++) {
          const agent = createdAgents[idx];
          const baseMisc = payload.agentTemplates[idx]?.system?.misc ?? {};
          const createdItems = [...agent.items];
          const selectionLevel = Math.max(1, (agent.system?.progression?.length ?? 20) - 1);
          const retained = drainedChoiceRows(agent.system, createdItems, selectionLevel)
            .filter(r => !r.later)
            .map(r => r.id);
          const drainedFlag = drainedApplicationPlan(agent.system, createdItems, null, {
            id: "bench-drain-1",
            levels: 1,
            source: "Bench stress hazard",
            note: "Benchmark stress drain state",
            reviewer: g.user.id,
            at: 1700000000000,
            retained,
            wealth: { lifestyle: 0, possessions: 0, spendingCash: 0 }
          });
          await agent.update({ "flags.spycraft2.drained": drainedFlag });
          if (
            agent.system?.drainedState?.levels !== 1 ||
            agent.system?.drainedState?.needsReview ||
            (agent.system?.drainedState?.selection?.retained?.length ?? 0) < 20
          ) {
            throw new Error(
              `Failed to seed active Drained state on ${agent.name}: ${JSON.stringify(agent.system?.drainedState)}`
            );
          }
          if (
            (agent.system?.misc?.defense ?? 0) !== (baseMisc.defense ?? 0) + 2 ||
            (agent.system?.misc?.fort ?? 0) !== (baseMisc.fort ?? 0) - 1
          ) {
            throw new Error(
              `Failed to apply ActiveEffect modifiers on ${agent.name}: ${JSON.stringify(agent.system?.misc)}`
            );
          }
        }
        const createdNpc = await ActorCtor.create({
          ...payload.npcTemplate,
          ownership: { default: C?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2, [g.user.id]: 3 }
        });

        await playerUser.update({ character: createdAgents[0].id });

        const linkedTokens = createdAgents.map((actor, idx) => ({
          name: actor.name,
          actorId: actor.id,
          actorLink: true,
          x: 200 + idx * 100,
          y: 400,
          disposition: C?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1
        }));

        const unlinkedTokens = Array.from({ length: 8 }, (_, idx) => ({
          name: `Security Guard ${idx + 1}`,
          actorId: createdNpc.id,
          actorLink: false,
          x: 700 + (idx % 4) * 100,
          y: 600 + Math.floor(idx / 4) * 200,
          disposition: C?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1,
          delta: {
            name: `Security Guard ${idx + 1}`,
            system: {
              vitality: { value: 24 + idx, max: 30 + idx },
              attributes: { dex: { value: 12 + (idx % 4) } }
            }
          }
        }));

        const scene = await SceneCtor.create({
          name: "Embassy Courtyard",
          active: true,
          width: 2000,
          height: 1500,
          grid: { size: 100, distance: 5, units: "ft" },
          flags: { spycraft2Bench: { seeded: true } },
          walls: [
            { c: [400, 300, 1200, 300] },
            { c: [1200, 300, 1200, 900] },
            { c: [400, 900, 1200, 900] },
            { c: [400, 300, 400, 900] }
          ],
          lights: [
            { x: 600, y: 500, config: { bright: 20, dim: 40 } },
            { x: 1000, y: 700, config: { bright: 20, dim: 40 } }
          ],
          tokens: [...linkedTokens, ...unlinkedTokens]
        });
        await scene.activate();

        const combat = await CombatCtor.create({ scene: scene.id, active: true });
        const sceneTokens = [...scene.tokens];
        await combat.createEmbeddedDocuments(
          "Combatant",
          sceneTokens.map((token, idx) => ({
            tokenId: token.id,
            sceneId: scene.id,
            actorId: token.actorId,
            initiative: 30 - idx
          }))
        );
        await combat.startCombat();
        await combat.activate?.();

        const chatDocs = payload.chatMessages.map((msg, idx) => {
          const agent = createdAgents[idx % createdAgents.length];
          const flags = structuredClone(msg.flags ?? {});
          if (flags.spycraft2) flags.spycraft2.actorUuid = agent.uuid;
          return {
            content: msg.content,
            flavor: msg.flavor,
            rolls: msg.rolls,
            speaker: { actor: agent.id, alias: agent.name },
            flags
          };
        });
        await ChatCtor.createDocuments(chatDocs);

        // Initialize mission objectives & GC Action Dice for Scenario 4.
        // Written to the mission setting directly: the old console's objective dialogs are gone (#491).
        const seeded = g.settings.get("spycraft2", "mission") ?? {};
        await g.settings.set("spycraft2", "mission", {
          ...seeded,
          objectives: [
            ...(seeded.objectives ?? []),
            {
              id: "benchObj1",
              name: "Recover diplomatic cipher",
              grade: 2,
              critical: false,
              complete: false,
              scenes: 1
            },
            {
              id: "benchObj2",
              name: "Extract informant without alarm",
              grade: 1,
              critical: true,
              complete: false,
              scenes: 1
            }
          ]
        });
        if (g.spycraft2?.gcDice?.initialize) {
          await g.spycraft2.gcDice.initialize({ playersPresent: 2, caliber: 5, replaceExisting: true });
        }

        // Persist default usage period lock mode ("items") explicitly.
        try {
          await g.settings.set("spycraft2", "lockMode", "items");
        } catch {
          // ignore if optional setting isn't registered identically
        }

        return {
          gcId: g.user.id,
          playerId: playerUser.id,
          agentIds: createdAgents.map(a => a.id),
          npcTemplateId: createdNpc.id,
          sceneId: scene.id,
          tokenCount: scene.tokens.size,
          combatants: combat.combatants.size,
          messages: g.messages.size
        };
      },
      { payload: seedPayload, probeId: BENCH_PROBE_MODULE_ID }
    );

    await context.close();
    await server.stop();
    server = null;

    // Boot once more briefly with GC so probe module + migrations settle cleanly into LevelDB before snapshot.
    server = await startFoundryServer({ foundryAppPath, dataDir, worldId });
    const settleCtx = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: true
    });
    await joinWorldAsUser(settleCtx.page, { baseUrl: server.url, username: "GC" });
    const probeLoaded = await settleCtx.page.evaluate(() => Boolean(globalThis.__SC2_BENCH__));
    await settleCtx.context.close();
    await server.stop();
    server = null;

    await browser.close();
    browser = null;

    const meta = expectedSnapshotMeta({ repoRoot, foundryAppPath });
    const snapshotDir = await saveWorldSnapshot(dataDir, worldId, meta);
    return {
      worldId,
      snapshotDir,
      probeLoaded,
      seeded: setupResult
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.stop().catch(() => {});
  }
}
