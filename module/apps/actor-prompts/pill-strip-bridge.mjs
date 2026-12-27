/**
 * Production bridge between roll dialogs (`actor-prompts/*.mjs`) and the lightweight `modifier-pills.mjs` strip.
 * Keeps `modifier-pills.mjs` browser-lightweight for `uiModuleUrl()` while wiring:
 *   1. Mandatory-condition / GC-ruling overrides -> GC approval relay (`askGC("modifierOverride", ...)`).
 *   2. Live Foundry document hooks (`updateToken`, `updateActor`, `updateRegion`, `updateWall`, `updateAmbientLight`,
 *      `updateScene`) -> `strip.updateLiveSources(...)`, cleaned up when the dialog closes.
 *   3. Cover pill overrides synced cleanly onto the submitted form.
 */
import { askGC, gcAvailable, registerRelay } from "../gc-relay.mjs";
import { installModifierPillStrip } from "../modifier-pills.mjs";
import { loc } from "../../i18n.mjs";

const LIVE_HOOKS = ["updateToken", "updateActor", "updateRegion", "updateWall", "updateAmbientLight", "updateScene"];

registerRelay("modifierOverride", {
  describe: data => ({
    title: loc`Modifier override request`,
    summary: loc`${data.actorName || loc`A character`} asks to override ${data.pillLabel || loc`a mandatory modifier`} (${data.reason || loc`GC review`}).`
  }),
  apply: async data => ({ approved: true, pillId: String(data?.pillId ?? "") })
});

/**
 * Mount the Modifier Pill Strip in a production roll dialog with GC approval relay and live hook invalidation.
 */
export function mountDialogModifierPills(
  root,
  { dialog = null, actor = null, buildPills = () => [], onChange = null } = {}
) {
  if (!root) return null;
  let strip = null;
  const onRequestGCApproval = async ({ pill, reason, requestedActive, generation }) => {
    if (!gcAvailable()) {
      const msg = loc`No GC is connected to approve overriding ${pill.label}.`;
      globalThis.ui?.notifications?.warn?.(msg);
      strip?.rejectOverride?.(pill.id, { generation, reason: msg });
      return null;
    }
    try {
      const response = await askGC("modifierOverride", {
        actorUuid: actor?.uuid ?? "",
        actorName: actor?.name ?? "",
        pillId: pill.id,
        pillLabel: pill.label,
        reason
      });
      if (response?.approved) strip?.approveOverride?.(pill.id, { requestedActive, generation });
      else strip?.rejectOverride?.(pill.id, { generation });
      return response;
    } catch {
      strip?.rejectOverride?.(pill.id, { generation });
      return null;
    }
  };

  strip = installModifierPillStrip(root, {
    pills: buildPills(),
    onRequestGCApproval,
    onChange
  });
  if (!strip) return null;

  const refresh = () => {
    try {
      strip.updateLiveSources(buildPills());
    } catch {
      /* ignore transient canvas/document errors while dialog is closing */
    }
  };

  const hooks = globalThis.Hooks;
  const registered = [];
  if (hooks?.on && hooks?.off) {
    for (const hookName of LIVE_HOOKS) {
      const fn = () => refresh();
      hooks.on(hookName, fn);
      registered.push([hookName, fn]);
    }
  }

  const cleanup = () => {
    for (const [hookName, fn] of registered) hooks?.off?.(hookName, fn);
    registered.length = 0;
  };
  dialog?.addEventListener?.("close", cleanup, { once: true });
  root.addEventListener?.("close", cleanup, { once: true });

  return { strip, refresh, cleanup };
}
