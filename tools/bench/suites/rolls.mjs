/**
 * Track A Rolls Suite:
 * - Cold contributor registration startup (module/apps/roll-contributors.mjs)
 * - Warm rollPipeline.dialog(), rollPipeline.modifiers(), rollPipeline.chatControls(),
 *   and breakdownTipRows() across agent-l20-stress and chat-log-200
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function buildPreparedActor(raw, { SpycraftActor, models, CollectionCtor }) {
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
  actor.items = new CollectionCtor(
    raw.items.map(it => [it.id, Object.assign(new globalThis.Item(), structuredClone(it), { parent: actor })])
  );
  const ModelCtor = models.actor[raw.type];
  actor.system = Object.assign(new ModelCtor(), structuredClone(raw.system), {
    parent: actor,
    _source: structuredClone(raw.system)
  });
  actor.prepareData();
  return actor;
}

export async function getRollCases({ fixtures, targetRoot, shim }) {
  const CollectionCtor = shim.FoundryCollection;
  const l20Raw = fixtures["agent-l20-stress"];
  const chatLog = fixtures["chat-log-200"];

  let rollPipelineRef = null;
  let breakdownTipRowsRef = null;
  let warmPrepared = false;

  // Defer contributor-bearing imports out of case discovery so startup-contributors runs truly cold.
  const prepareWorld = async () => {
    if (!rollPipelineRef) {
      ({ rollPipeline: rollPipelineRef } = await import(
        pathToFileURL(join(targetRoot, "module", "rules", "roll-pipeline.mjs")).href
      ));
    }
    if (!breakdownTipRowsRef) {
      ({ breakdownTipRows: breakdownTipRowsRef } = await import(
        pathToFileURL(join(targetRoot, "module", "rolls", "chat-breakdown.mjs")).href
      ));
    }
    const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
    const { SpycraftActor } = await import(pathToFileURL(join(targetRoot, "module", "documents", "actor.mjs")).href);
    await import(pathToFileURL(join(targetRoot, "module", "apps", "actor-prompts", "index.mjs")).href);
    await import(pathToFileURL(join(targetRoot, "module", "apps", "actor-workflows.mjs")).href);
    await import(pathToFileURL(join(targetRoot, "module", "apps", "roll-contributors.mjs")).href);

    if (!warmPrepared) {
      globalThis.game.actors.clear();
      const l20 = buildPreparedActor(l20Raw, { SpycraftActor, models, CollectionCtor });
      globalThis.game.actors.set(l20.id, l20);
      for (const raw of fixtures["combat-actors"]) {
        if (raw.id === l20.id) continue;
        const a = buildPreparedActor(raw, { SpycraftActor, models, CollectionCtor });
        globalThis.game.actors.set(a.id, a);
      }
      globalThis.game.messages.clear();
      for (const msg of chatLog) {
        globalThis.game.messages.set(msg.id, structuredClone(msg));
      }
      warmPrepared = true;
    }
    const l20 = globalThis.game.actors.get(l20Raw.id);
    const weapon = l20.items.find(i => i.type === "weapon");
    return { l20, weapon, rollPipeline: rollPipelineRef, breakdownTipRows: breakdownTipRowsRef };
  };

  return [
    {
      id: "rolls/startup-contributors",
      suite: "rolls",
      regime: "cold",
      async: true,
      async run() {
        const { rollPipeline } = await import(
          pathToFileURL(join(targetRoot, "module", "rules", "roll-pipeline.mjs")).href
        );
        await import(pathToFileURL(join(targetRoot, "module", "apps", "roll-contributors.mjs")).href);
        return { count: rollPipeline.ids.length };
      },
      fingerprint: res => res.count | 0,
      checksum: res => JSON.stringify({ count: res.count }),
      counters: res => ({ contributorCount: res.count })
    },
    {
      id: "rolls/pipeline-dialog",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        const { l20, weapon, rollPipeline } = await prepareWorld();
        this.l20 = l20;
        this.weapon = weapon;
        this.rollPipeline = rollPipeline;
        this.feats = new Set(l20.system.activeFeatNames ?? []);
        this.skillCheck = globalThis.CONFIG.SPYCRAFT.skills.sneak?.checks?.[0] ?? {
          id: "hide",
          name: "Hide",
          attributes: ["dex"],
          error: 1
        };
      },
      preparePool(count) {
        return Array.from({ length: count }, () => ({
          skillCtx: {
            dialog: "skill",
            actor: this.l20,
            system: this.l20.system,
            feats: this.feats,
            skillKey: "sneak",
            check: this.skillCheck,
            esc: globalThis.foundry.utils.escapeHTML,
            options: {}
          },
          attackCtx: {
            dialog: "attack",
            actor: this.l20,
            system: this.l20.system,
            feats: this.feats,
            item: this.weapon,
            weapon: this.weapon,
            esc: globalThis.foundry.utils.escapeHTML,
            options: {}
          }
        }));
      },
      run(ctxPair) {
        const a = this.rollPipeline.dialog(ctxPair.skillCtx);
        const b = this.rollPipeline.dialog(ctxPair.attackCtx);
        return a.length + b.length;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n > 0)
    },
    {
      id: "rolls/pipeline-modifiers",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        const { l20, weapon, rollPipeline } = await prepareWorld();
        this.l20 = l20;
        this.weapon = weapon;
        this.rollPipeline = rollPipeline;
      },
      preparePool(count) {
        return Array.from({ length: count }, () => ({
          planCtx: {
            checkKind: "attack",
            stage: "plan",
            actor: this.l20,
            system: this.l20.system,
            item: this.weapon,
            weapon: this.weapon,
            options: {}
          },
          rollCtx: {
            checkKind: "attack",
            stage: "roll",
            actor: this.l20,
            system: this.l20.system,
            item: this.weapon,
            weapon: this.weapon,
            options: {}
          }
        }));
      },
      run(pair) {
        const p = this.rollPipeline.modifiers(pair.planCtx);
        const r = this.rollPipeline.modifiers(pair.rollCtx);
        return p.rows.length + r.rows.length + p.total + r.total;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n)
    },
    {
      id: "rolls/pipeline-chat-controls",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        const { l20, rollPipeline } = await prepareWorld();
        this.l20 = l20;
        this.rollPipeline = rollPipeline;
        this.entries = chatLog.map(msg => ({
          message: msg,
          check: msg.flags.spycraft2,
          actor: globalThis.fromUuidSync(msg.flags.spycraft2.actorUuid) ?? l20,
          user: globalThis.game.user,
          checkKind: msg.flags.spycraft2.checkKind
        }));
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.entries);
      },
      run(entries) {
        let total = 0;
        for (const ctx of entries) {
          total += this.rollPipeline.chatControls(ctx).length;
        }
        return total;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n)
    },
    {
      id: "rolls/breakdown-tip-rows",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        const { breakdownTipRows } = await prepareWorld();
        this.breakdownTipRows = breakdownTipRows;
        this.checks = chatLog.map(msg => msg.flags.spycraft2);
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.checks);
      },
      run(checks) {
        let rows = 0;
        for (const check of checks) {
          rows += this.breakdownTipRows(check)?.length ?? 0;
        }
        return rows;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n)
    }
  ];
}
