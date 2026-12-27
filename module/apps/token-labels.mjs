/** Token numbers on the GC's client and on map nameplates; the numbering itself is in rules/token-numbers.mjs. */
import { numberedName, tokenNumberUpdates } from "../rules/token-numbers.mjs";
import { currentDamageTrack, damageSaveDC } from "../rules/gc/npc-damage.mjs";
import { npcIsSpecial, spendProfile } from "../rules/gc/npc-state.mjs";
import { sceneEpoch } from "./gc/state.mjs";
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";
import { readSetting } from "../settings.mjs";

const NPC_BADGE_SETTING = "npcDamageCanvasBadge";

export {
  combatantName,
  numberedName,
  shownCombatantName,
  tokenNumber,
  tokenNumberUpdates,
  tokenNumbers
} from "../rules/token-numbers.mjs";

/** Compact GC-only canvas badge text for a damaged Standard NPC token, or "" when undamaged/Special/disabled. */
export function npcDamageBadgeText(actor, { gm = globalThis.game?.user?.isGM === true } = {}) {
  if (!gm || !actor || actor.type !== "npc" || npcIsSpecial(actor)) return "";
  if (readSetting(NPC_BADGE_SETTING, false) !== true) return "";
  const track = currentDamageTrack(actor.system?.damageTrack, sceneEpoch());
  const accumulated = Math.max(0, Number(track.accumulated) || 0);
  const failures = Math.max(0, Number(track.failures) || 0);
  const ignored = Math.max(0, Number(track.ignored) || 0);
  if (accumulated <= 0 && failures <= 0 && ignored <= 0) return "";
  const nextDC = damageSaveDC(accumulated);
  const tough = Math.max(0, Number(spendProfile(actor)?.tough ?? 0) || 0);
  const parts = [loc`DC ${nextDC}`];
  if (failures > 0) parts.push(failures === 1 ? loc`1 fail` : loc`${failures} fails`);
  if (tough > 0) parts.push(loc`Tough ${ignored}/${tough}`);
  return parts.join(" · ");
}

/** Core redraws take the numbered label and optional GC-only damaged-NPC badge; visibility remains a core decision. */
export function numberedTokenClass(Base) {
  return class SpycraftNumberedToken extends Base {
    _refreshNameplate() {
      super._refreshNameplate();
      if (this.nameplate && this.document) this.nameplate.text = numberedName(this.document.name ?? "", this.document);
      this._refreshNpcDamageBadge();
    }

    _refreshNpcDamageBadge() {
      const text = npcDamageBadgeText(this.actor);
      if (!text || !globalThis.PIXI?.Text) {
        if (this._sc2NpcBadge) this._sc2NpcBadge.visible = false;
        return;
      }
      if (!this._sc2NpcBadge) {
        const style = new globalThis.PIXI.TextStyle({
          fontFamily: "Signika, sans-serif",
          fontSize: 13,
          fontWeight: "600",
          fill: "#fbf9f3",
          stroke: "#101414",
          strokeThickness: 3
        });
        this._sc2NpcBadge = new globalThis.PIXI.Text(text, style);
        this._sc2NpcBadge.anchor?.set?.(0.5, 0);
        this.addChild?.(this._sc2NpcBadge);
      } else {
        this._sc2NpcBadge.text = text;
      }
      this._sc2NpcBadge.visible = true;
      const width = this.w ?? this.bounds?.width ?? 100;
      const height = this.h ?? this.bounds?.height ?? 100;
      this._sc2NpcBadge.position?.set?.(width / 2, height + 2);
    }

    _destroy(options) {
      if (this._sc2NpcBadge) {
        try {
          this._sc2NpcBadge.destroy?.();
        } catch {
          /* already destroyed */
        }
        this._sc2NpcBadge = null;
      }
      return super._destroy?.(options);
    }
  };
}

/** On the active GC's client, a token placed or renamed into a shared name fixes the numbers of its name. */
export function installTokenNumbers() {
  if (globalThis.game?.settings)
    game.settings.register("spycraft2", NPC_BADGE_SETTING, {
      name: loc`Show Standard NPC Damage Save badge on tokens`,
      hint: loc`GC-only canvas badge showing next Damage save DC and failed saves once a Standard NPC takes damage.`,
      scope: "client",
      config: true,
      type: Boolean,
      default: false,
      onChange: () => {
        for (const token of globalThis.canvas?.tokens?.placeables ?? []) {
          token._refreshNpcDamageBadge?.();
        }
      }
    });
  const config = globalThis.CONFIG?.Token;
  if (config?.objectClass) config.objectClass = numberedTokenClass(config.objectClass);
  const queues = new WeakMap();
  const refresh = scene => {
    for (const token of scene?.tokens ?? []) token.object?.renderFlags?.set?.({ refreshNameplate: true });
  };
  const fix = (token, newestId = token.id) => {
    const scene = token?.parent;
    if (!scene || !isLeadGM()) return;
    const pending = (queues.get(scene) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (!isLeadGM()) return;
        const updates = tokenNumberUpdates(token, { newestId });
        if (updates.length) await scene.updateEmbeddedDocuments("Token", updates);
        refresh(scene);
      });
    queues.set(scene, pending);
    pending.catch(() =>
      globalThis.ui?.notifications?.warn?.(
        loc`Token numbers could not be saved. Review the scene before adding more copies.`
      )
    );
    return pending;
  };
  globalThis.Hooks?.on?.("createToken", token => {
    refresh(token.parent);
    return fix(token);
  });
  globalThis.Hooks?.on?.("updateToken", (token, changed) => {
    if (Object.hasOwn(changed ?? {}, "name")) {
      refresh(token.parent);
      return fix(token);
    }
    if (
      changed?.flags?.spycraft2?.tokenNumber !== undefined ||
      changed?.flags?.spycraft2?.tokenNumberName !== undefined ||
      Object.hasOwn(changed ?? {}, "flags.spycraft2.tokenNumber") ||
      Object.hasOwn(changed ?? {}, "flags.spycraft2.tokenNumberName")
    )
      refresh(token.parent);
  });
  globalThis.Hooks?.on?.("deleteToken", token => refresh(token.parent));
  globalThis.Hooks?.on?.("updateActor", (actor, changed) => {
    if (
      actor?.type === "npc" &&
      (changed?.system?.damageTrack !== undefined ||
        Object.hasOwn(changed ?? {}, "system.damageTrack") ||
        changed?.system?.npcType !== undefined ||
        changed?.system?.promotion !== undefined)
    ) {
      for (const token of actor.getActiveTokens?.(true) ?? []) token._refreshNpcDamageBadge?.();
    }
  });
  globalThis.Hooks?.on?.("updateSetting", setting => {
    if (setting?.key === "spycraft2.usagePeriods") {
      for (const token of globalThis.canvas?.tokens?.placeables ?? []) token._refreshNpcDamageBadge?.();
    }
  });
  globalThis.Hooks?.on?.("canvasReady", canvas => {
    const scene = canvas?.scene ?? globalThis.canvas?.scene;
    refresh(scene);
    if (!isLeadGM()) return;
    const names = new Set();
    for (const token of scene?.tokens ?? [])
      if (!names.has(token.name)) {
        names.add(token.name);
        if (tokenNumberUpdates(token, { newestId: "" }).length) fix(token, "");
      }
  });
}
