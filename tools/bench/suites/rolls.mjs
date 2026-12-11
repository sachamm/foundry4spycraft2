/** Track A Rolls Suite: cold contributor registration plus warm dialog/modifiers/chatControls/breakdown benchmarks. */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function getRollCases({ fixtures, targetRoot, shim }) {
  const [CollectionCtor, l20Raw, chatLog] = [
    shim.FoundryCollection,
    fixtures["agent-l20-stress"],
    fixtures["chat-log-200"]
  ];
  const load = p => import(pathToFileURL(join(targetRoot, ...p)).href);
  let [rollPipelineRef, breakdownTipRowsRef, warmPrepared] = [null, null, false];

  // Defer contributor-bearing imports out of case discovery so startup-contributors runs truly cold.
  const prepareWorld = async () => {
    rollPipelineRef ??= (await load(["module", "rules", "roll-pipeline.mjs"])).rollPipeline;
    breakdownTipRowsRef ??= (await load(["module", "rolls", "chat-breakdown.mjs"])).breakdownTipRows;
    const models = await load(["module", "data", "_module.mjs"]);
    const { SpycraftActor } = await load(["module", "documents", "actor.mjs"]);
    await load(["module", "apps", "actor-prompts", "index.mjs"]);
    await load(["module", "apps", "actor-workflows.mjs"]);
    await load(["module", "apps", "roll-contributors.mjs"]);

    if (!warmPrepared) {
      shim.seedCombatWorld(fixtures, { ActorCtor: SpycraftActor, models, CollectionCtor });
      globalThis.game.messages.clear();
      for (const msg of chatLog) globalThis.game.messages.set(msg.id, structuredClone(msg));
      warmPrepared = true;
    }
    const l20 = globalThis.game.actors.get(l20Raw.id);
    return {
      l20,
      weapon: l20.items.find(i => i.type === "weapon"),
      rollPipeline: rollPipelineRef,
      breakdownTipRows: breakdownTipRowsRef
    };
  };

  return [
    {
      id: "rolls/startup-contributors",
      suite: "rolls",
      regime: "cold",
      async: true,
      async run() {
        const { rollPipeline } = await load(["module", "rules", "roll-pipeline.mjs"]);
        await load(["module", "apps", "roll-contributors.mjs"]);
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
        Object.assign(this, await prepareWorld(), {
          skillCheck: globalThis.CONFIG.SPYCRAFT.skills.sneak?.checks?.[0] ?? {
            id: "hide",
            name: "Hide",
            attributes: ["dex"],
            error: 1
          }
        });
        this.feats = new Set(this.l20.system.activeFeatNames ?? []);
      },
      preparePool(count) {
        const base = {
          actor: this.l20,
          system: this.l20.system,
          feats: this.feats,
          esc: globalThis.foundry.utils.escapeHTML,
          options: {}
        };
        return Array.from({ length: count }, () => ({
          skillCtx: { ...base, dialog: "skill", skillKey: "sneak", check: this.skillCheck },
          attackCtx: { ...base, dialog: "attack", item: this.weapon, weapon: this.weapon }
        }));
      },
      run(pair) {
        return this.rollPipeline.dialog(pair.skillCtx).length + this.rollPipeline.dialog(pair.attackCtx).length;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n > 0)
    },
    {
      id: "rolls/pipeline-modifiers",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        Object.assign(this, await prepareWorld());
      },
      preparePool(count) {
        const base = {
          checkKind: "attack",
          actor: this.l20,
          system: this.l20.system,
          item: this.weapon,
          weapon: this.weapon,
          options: {}
        };
        return Array.from({ length: count }, () => ({
          planCtx: { ...base, stage: "plan" },
          rollCtx: { ...base, stage: "roll" }
        }));
      },
      run(pair) {
        const p = this.rollPipeline.modifiers(pair.planCtx);
        const r = this.rollPipeline.modifiers(pair.rollCtx);
        return p.rows.length + r.rows.length + p.total + r.total;
      },
      fingerprint: n => n | 0,
      checksum: String
    },
    {
      id: "rolls/pipeline-chat-controls",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        Object.assign(this, await prepareWorld());
        this.entries = chatLog.map(msg => ({
          message: msg,
          check: msg.flags.spycraft2,
          actor: globalThis.fromUuidSync(msg.flags.spycraft2.actorUuid) ?? this.l20,
          user: globalThis.game.user,
          checkKind: msg.flags.spycraft2.checkKind
        }));
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.entries);
      },
      run(entries) {
        let total = 0;
        for (const ctx of entries) total += this.rollPipeline.chatControls(ctx).length;
        return total;
      },
      fingerprint: n => n | 0,
      checksum: String
    },
    {
      id: "rolls/breakdown-tip-rows",
      suite: "rolls",
      regime: "warm",
      async prepareOnce() {
        Object.assign(this, await prepareWorld());
        this.checks = chatLog.map(msg => msg.flags.spycraft2);
      },
      preparePool(count) {
        return Array.from({ length: count }, () => this.checks);
      },
      run(checks) {
        let rows = 0;
        for (const check of checks) rows += this.breakdownTipRows(check)?.length ?? 0;
        return rows;
      },
      fingerprint: n => n | 0,
      checksum: String
    }
  ];
}
