/**
 * Track A Sheets & Templates Suite:
 * - Sequential async _prepareContext() on AgentSheet, NpcSheet, and consoleContext()
 *   recording enrichHTML call count and input bytes (timing labeled JS-orchestration-only)
 * - Handlebars template rendering via tools/lib/hbs-harness.mjs across all 8 agent PARTS,
 *   npc-sheet.hbs, and gc-console.hbs (split into Cold vs. Warm regimes)
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const AGENT_PART_TEMPLATES = [
  ["rail", "systems/spycraft2/templates/actor/agent-rail.hbs"],
  ["track", "systems/spycraft2/templates/actor/agent-track.hbs"],
  ["tabs", "templates/generic/tab-navigation.hbs"],
  ["play", "systems/spycraft2/templates/actor/agent-main.hbs"],
  ["skills", "systems/spycraft2/templates/actor/agent-skills.hbs"],
  ["gear", "systems/spycraft2/templates/actor/agent-gear.hbs"],
  ["abilities", "systems/spycraft2/templates/actor/agent-abilities.hbs"],
  ["dossier", "systems/spycraft2/templates/actor/agent-dossier.hbs"]
];

export const TAB_NAV_FALLBACK =
  '<nav class="sheet-tabs tabs">{{#each tabs}}<button type="button" data-action="tab" data-group="primary" data-tab="{{id}}" class="{{cssClass}}">{{localize label}}</button>{{/each}}</nav>';

function hydrateActor(raw, { SpycraftActor, models, CollectionCtor }) {
  const actor = new SpycraftActor({
    id: raw.id,
    _id: raw.id,
    uuid: raw.uuid,
    name: raw.name,
    type: raw.type,
    img: raw.img,
    flags: structuredClone(raw.flags ?? {}),
    statuses: new Set(raw.statuses ?? []),
    effects: new CollectionCtor(),
    isOwner: true,
    hasPlayerOwner: raw.type === "agent",
    isToken: false,
    _source: { system: structuredClone(raw.system) }
  });
  const items = new CollectionCtor(
    raw.items.map(it => [it.id, Object.assign(new globalThis.Item(), structuredClone(it), { parent: actor })])
  );
  actor.items = items;
  const ModelCtor = models.actor[raw.type];
  actor.system = Object.assign(new ModelCtor(), structuredClone(raw.system), {
    parent: actor,
    _source: structuredClone(raw.system)
  });
  actor.prepareData();
  return actor;
}

function setupWorld({ fixtures, SpycraftActor, models, CollectionCtor }) {
  globalThis.game.actors.clear();
  globalThis.game.combats.clear();
  const combat12 = fixtures["combat-12"];
  const hydratedMap = new Map();

  for (const raw of fixtures["combat-actors"]) {
    const actor = hydrateActor(raw, { SpycraftActor, models, CollectionCtor, combat: null });
    globalThis.game.actors.set(actor.id, actor);
    hydratedMap.set(actor.id, actor);
  }

  const turns = combat12.combatants.map(c => ({
    id: c.id,
    actor: hydratedMap.get(c.actorId) ?? { uuid: c.actorUuid },
    initiative: c.initiative,
    hasPlayerOwner: c.hasPlayerOwner,
    isDefeated: c.isDefeated,
    flags: structuredClone(c.flags ?? {})
  }));
  const combat = {
    id: combat12.id,
    _id: combat12.id,
    uuid: `Combat.${combat12.id}`,
    round: combat12.round,
    turn: combat12.turn,
    started: combat12.started,
    turns,
    combatants: new CollectionCtor(turns.map(t => [t.id, t])),
    combatant: turns[combat12.turn]
  };
  for (const t of turns) t.parent = combat;
  globalThis.game.combats.set(combat.id, combat);
  globalThis.game.combat = combat;

  for (const actor of hydratedMap.values()) {
    actor.prepareData();
  }
  return { combat, actors: hydratedMap };
}

export async function getSheetCases({ fixtures, targetRoot, shim }) {
  await import(pathToFileURL(join(targetRoot, "module", "apps", "actor-prompts", "index.mjs")).href);
  await import(pathToFileURL(join(targetRoot, "module", "apps", "actor-workflows.mjs")).href);
  const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
  const { SpycraftActor } = await import(pathToFileURL(join(targetRoot, "module", "documents", "actor.mjs")).href);
  const { SpycraftAgentSheet, SpycraftNpcSheet } = await import(
    pathToFileURL(join(targetRoot, "module", "sheets", "actor-sheet.mjs")).href
  );
  const { consoleContext } = await import(pathToFileURL(join(targetRoot, "module", "apps", "gc", "console.mjs")).href);
  const { createEnvironment } = await import(pathToFileURL(join(targetRoot, "tools", "lib", "hbs-harness.mjs")).href);

  const CollectionCtor = shim.FoundryCollection;
  const l20Raw = fixtures["agent-l20-stress"];
  const npcRaw = fixtures["npc-special-stress"];

  const prepareWorldAndTargets = () => {
    const { actors } = setupWorld({ fixtures, SpycraftActor, models, CollectionCtor });
    const l20 = actors.get(l20Raw.id);
    const npc = actors.get(npcRaw.id);
    return { l20, npc };
  };

  return [
    {
      id: "sheets/agent-prepare-context-l20",
      suite: "sheets-and-templates",
      regime: "warm",
      async: true,
      meta: { timingScope: "js-orchestration-only" },
      prepareOnce() {
        const { l20 } = prepareWorldAndTargets();
        this.actor = l20;
      },
      preparePool(count) {
        return Array.from({ length: count }, () => new SpycraftAgentSheet(this.actor));
      },
      async run(sheet) {
        shim.resetEnrichStats();
        const context = await sheet._prepareContext({});
        const enrich = shim.getEnrichStats();
        return { context, enrich };
      },
      fingerprint: res =>
        ((res.context?.weapons?.length ?? 0) * 1009 +
          (res.context?.feats?.length ?? 0) * 31 +
          (res.enrich?.calls ?? 0)) |
        0,
      checksum: res =>
        JSON.stringify({
          weapons: res.context?.weapons?.length ?? 0,
          feats: res.context?.feats?.length ?? 0,
          skills: res.context?.skills?.length ?? 0,
          enrichCalls: res.enrich?.calls ?? 0,
          enrichBytes: res.enrich?.bytes ?? 0
        }),
      counters: res => ({
        enrichCalls: res.enrich?.calls ?? 0,
        enrichBytes: res.enrich?.bytes ?? 0
      })
    },
    {
      id: "sheets/npc-prepare-context-special",
      suite: "sheets-and-templates",
      regime: "warm",
      async: true,
      meta: { timingScope: "js-orchestration-only" },
      prepareOnce() {
        const { npc } = prepareWorldAndTargets();
        this.actor = npc;
      },
      preparePool(count) {
        return Array.from({ length: count }, () => {
          const sheet = new SpycraftNpcSheet(this.actor);
          sheet._editMode = false;
          return sheet;
        });
      },
      async run(sheet) {
        shim.resetEnrichStats();
        const context = await sheet._prepareContext({});
        const enrich = shim.getEnrichStats();
        return { context, enrich };
      },
      fingerprint: res =>
        ((res.context?.weapons?.length ?? 0) * 1009 +
          (res.context?.abilities?.length ?? 0) * 31 +
          (res.enrich?.calls ?? 0)) |
        0,
      checksum: res =>
        JSON.stringify({
          weapons: res.context?.weapons?.length ?? 0,
          abilities: res.context?.abilities?.length ?? 0,
          enrichCalls: res.enrich?.calls ?? 0,
          enrichBytes: res.enrich?.bytes ?? 0
        }),
      counters: res => ({
        enrichCalls: res.enrich?.calls ?? 0,
        enrichBytes: res.enrich?.bytes ?? 0
      })
    },
    {
      id: "sheets/gc-console-context",
      suite: "sheets-and-templates",
      regime: "warm",
      prepareOnce() {
        prepareWorldAndTargets();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => ({}));
      },
      run() {
        return consoleContext();
      },
      fingerprint: ctx => ((ctx?.mission?.team?.length ?? 0) * 1009 + (ctx?.combat?.turns?.length ?? 0)) | 0,
      checksum: ctx =>
        JSON.stringify({
          team: ctx?.mission?.team?.length ?? 0,
          hasCombat: Boolean(ctx?.combat),
          primary: ctx?.primary ?? null
        })
    },
    {
      id: "sheets/hbs-cold-all",
      suite: "sheets-and-templates",
      regime: "cold",
      async: true,
      async run() {
        const { l20, npc } = prepareWorldAndTargets();
        const agentCtx = await new SpycraftAgentSheet(l20)._prepareContext({});
        const npcSheet = new SpycraftNpcSheet(npc);
        npcSheet._editMode = false;
        const npcCtx = await npcSheet._prepareContext({});
        const consoleCtx = consoleContext();
        const env = createEnvironment({ sources: { "templates/generic/tab-navigation.hbs": TAB_NAV_FALLBACK } });
        let bytes = 0;
        for (const [, path] of AGENT_PART_TEMPLATES) {
          bytes += Buffer.byteLength(env.render(path, agentCtx, { root: agentCtx }), "utf8");
        }
        bytes += Buffer.byteLength(
          env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", npcCtx, { root: npcCtx }),
          "utf8"
        );
        bytes += Buffer.byteLength(
          env.render("systems/spycraft2/templates/apps/gc-console.hbs", consoleCtx, { root: consoleCtx }),
          "utf8"
        );
        return { bytes };
      },
      fingerprint: res => res.bytes | 0,
      checksum: res => JSON.stringify({ templateCount: AGENT_PART_TEMPLATES.length + 2, ok: res.bytes > 0 }),
      counters: res => ({ renderedBytes: res.bytes, templates: AGENT_PART_TEMPLATES.length + 2 })
    },
    {
      id: "sheets/hbs-warm-agent-parts",
      suite: "sheets-and-templates",
      regime: "warm",
      async prepareOnce() {
        const { l20 } = prepareWorldAndTargets();
        this.agentCtx = await new SpycraftAgentSheet(l20)._prepareContext({});
        this.env = createEnvironment({ sources: { "templates/generic/tab-navigation.hbs": TAB_NAV_FALLBACK } });
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.agentCtx);
      },
      run(ctx) {
        let total = 0;
        for (const [, path] of AGENT_PART_TEMPLATES) {
          total += this.env.render(path, ctx, { root: ctx }).length;
        }
        return total;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n > 0)
    },
    {
      id: "sheets/hbs-warm-npc",
      suite: "sheets-and-templates",
      regime: "warm",
      async prepareOnce() {
        const { npc } = prepareWorldAndTargets();
        const sheet = new SpycraftNpcSheet(npc);
        sheet._editMode = false;
        this.npcCtx = await sheet._prepareContext({});
        this.env = createEnvironment();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.npcCtx);
      },
      run(ctx) {
        return this.env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", ctx, { root: ctx }).length;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n > 0)
    },
    {
      id: "sheets/hbs-warm-gc-console",
      suite: "sheets-and-templates",
      regime: "warm",
      prepareOnce() {
        prepareWorldAndTargets();
        this.consoleCtx = consoleContext();
        this.env = createEnvironment();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.consoleCtx);
      },
      run(ctx) {
        return this.env.render("systems/spycraft2/templates/apps/gc-console.hbs", ctx, { root: ctx }).length;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n > 0)
    }
  ];
}
