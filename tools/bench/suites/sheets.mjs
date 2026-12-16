/** Track A Sheets & Templates Suite: async _prepareContext() and Handlebars template benchmarks. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const hashHtml = chunks => {
  const h = createHash("sha256");
  for (const s of Array.isArray(chunks) ? chunks : [chunks])
    h.update(String(s).replace(/app-[a-f0-9]+/gi, "app-0")).update("\0");
  return h.digest("hex").slice(0, 24);
};

export const AGENT_PART_TEMPLATES = [
  ["rail", "actor/agent-rail"],
  ["track", "actor/agent-track"],
  ["tabs", "generic/tab-navigation"],
  ["play", "actor/agent-main"],
  ["skills", "actor/agent-skills"],
  ["gear", "actor/agent-gear"],
  ["abilities", "actor/agent-abilities"],
  ["dossier", "actor/agent-dossier"]
].map(([id, p]) => [id, id === "tabs" ? `templates/${p}.hbs` : `systems/spycraft2/templates/${p}.hbs`]);

export const TAB_NAV_FALLBACK =
  '<nav class="sheet-tabs tabs">{{#each tabs}}<button type="button" data-action="tab" data-group="primary" data-tab="{{id}}" class="{{cssClass}}">{{localize label}}</button>{{/each}}</nav>';

export async function getSheetCases({ fixtures, targetRoot, shim }) {
  const load = p => import(pathToFileURL(join(targetRoot, ...p)).href);
  await load(["module", "apps", "actor-prompts", "index.mjs"]);
  await load(["module", "apps", "actor-workflows.mjs"]);
  const models = await load(["module", "data", "_module.mjs"]);
  const { SpycraftActor } = await load(["module", "documents", "actor.mjs"]);
  const { SpycraftAgentSheet, SpycraftNpcSheet } = await load(["module", "sheets", "actor-sheet.mjs"]);
  const { consoleContext } = await load(["module", "apps", "gc", "console.mjs"]);
  const { createEnvironment } = await load(["tools", "lib", "hbs-harness.mjs"]);

  const [CollectionCtor, l20Id, npcId] = [
    shim.FoundryCollection,
    fixtures["agent-l20-stress"].id,
    fixtures["npc-special-stress"].id
  ];
  const prepWorld = () => {
    const { actors } = shim.seedCombatWorld(fixtures, { ActorCtor: SpycraftActor, models, CollectionCtor });
    return { l20: actors.get(l20Id), npc: actors.get(npcId) };
  };
  const newNpcSheet = npc => Object.assign(new SpycraftNpcSheet(npc), { _editMode: false });

  const prepareContextCase = ({ id, targetKey, makeSheet, thirdProp, thirdCkKey }) => ({
    id,
    suite: "sheets-and-templates",
    regime: "warm",
    async: true,
    meta: { timingScope: "js-orchestration-only" },
    prepareOnce() {
      this.actor = prepWorld()[targetKey];
    },
    preparePool(count) {
      return Array.from({ length: count }, () => makeSheet(this.actor));
    },
    async run(sheet) {
      shim.resetEnrichStats();
      return { context: await sheet._prepareContext({}), enrich: shim.getEnrichStats() };
    },
    fingerprint: r =>
      ((r.context?.weapons?.length ?? 0) * 1009 + (r.context?.[thirdProp]?.length ?? 0) * 31 + (r.enrich?.calls ?? 0)) |
      0,
    checksum: r =>
      JSON.stringify({
        weapons: r.context?.weapons?.length ?? 0,
        [thirdProp]: r.context?.[thirdProp]?.length ?? 0,
        ...(thirdCkKey ? { [thirdCkKey]: r.context?.[thirdCkKey]?.length ?? 0 } : {}),
        enrichCalls: r.enrich?.calls ?? 0,
        enrichBytes: r.enrich?.bytes ?? 0
      }),
    counters: r => ({ enrichCalls: r.enrich?.calls ?? 0, enrichBytes: r.enrich?.bytes ?? 0 })
  });

  const hbsWarmCase = (id, setup, render) => ({
    id,
    suite: "sheets-and-templates",
    regime: "warm",
    async prepareOnce() {
      const state = await setup();
      this.ctx = state.ctx;
      this.env = state.env;
    },
    preparePool(count) {
      return Array.from({ length: count }, () => this.ctx);
    },
    run(ctx) {
      return render(this.env, ctx);
    },
    fingerprint: out => (Array.isArray(out) ? out.reduce((s, x) => s + x.length, 0) : out.length) | 0,
    checksum: hashHtml
  });

  return [
    prepareContextCase({
      id: "sheets/agent-prepare-context-l20",
      targetKey: "l20",
      makeSheet: a => new SpycraftAgentSheet(a),
      thirdProp: "feats",
      thirdCkKey: "skills"
    }),
    prepareContextCase({
      id: "sheets/npc-prepare-context-special",
      targetKey: "npc",
      makeSheet: newNpcSheet,
      thirdProp: "abilities"
    }),
    {
      id: "sheets/gc-console-context",
      suite: "sheets-and-templates",
      regime: "warm",
      prepareOnce: () => prepWorld(),
      preparePool: count => Array.from({ length: count }, () => ({})),
      run: () => consoleContext(),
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
      meta: { timingScope: "context-and-handlebars-cold-compile" },
      async run() {
        const { l20, npc } = prepWorld();
        const agentCtx = await new SpycraftAgentSheet(l20)._prepareContext({});
        const npcCtx = await newNpcSheet(npc)._prepareContext({});
        const consoleCtx = consoleContext();
        const env = createEnvironment({ sources: { "templates/generic/tab-navigation.hbs": TAB_NAV_FALLBACK } });
        const outs = [
          ...AGENT_PART_TEMPLATES.map(([, p]) => env.render(p, agentCtx, { root: agentCtx })),
          env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", npcCtx, { root: npcCtx }),
          env.render("systems/spycraft2/templates/apps/gc-console-combat.hbs", consoleCtx, { root: consoleCtx })
        ];
        const bytes = outs.reduce((sum, html) => sum + Buffer.byteLength(html, "utf8"), 0);
        return { bytes, hash: hashHtml(outs) };
      },
      fingerprint: res => res.bytes | 0,
      checksum: res =>
        JSON.stringify({ templateCount: AGENT_PART_TEMPLATES.length + 2, bytes: res.bytes, hash: res.hash }),
      counters: res => ({ renderedBytes: res.bytes, templates: AGENT_PART_TEMPLATES.length + 2 })
    },
    hbsWarmCase(
      "sheets/hbs-warm-agent-parts",
      async () => ({
        ctx: await new SpycraftAgentSheet(prepWorld().l20)._prepareContext({}),
        env: createEnvironment({ sources: { "templates/generic/tab-navigation.hbs": TAB_NAV_FALLBACK } })
      }),
      (env, ctx) => AGENT_PART_TEMPLATES.map(([, p]) => env.render(p, ctx, { root: ctx }))
    ),
    hbsWarmCase(
      "sheets/hbs-warm-npc",
      async () => ({ ctx: await newNpcSheet(prepWorld().npc)._prepareContext({}), env: createEnvironment() }),
      (env, ctx) => env.render("systems/spycraft2/templates/actor/npc-sheet.hbs", ctx, { root: ctx })
    ),
    hbsWarmCase(
      "sheets/hbs-warm-gc-console",
      () => {
        prepWorld();
        return { ctx: consoleContext(), env: createEnvironment() };
      },
      (env, ctx) => env.render("systems/spycraft2/templates/apps/gc-console-combat.hbs", ctx, { root: ctx })
    )
  ];
}
