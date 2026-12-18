/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Zero-dependency drag-to-hotbar helper for GC Console buttons. Kept separate from `console-actions.mjs` so the
 * console shell (`shell.mjs`) can wire draggable top-pane tools without pulling the full action graph.
 */
export const GC_TOOL_DRAG = "spycraft2.gcTool";

const hasAction = (allowed, action) =>
  allowed instanceof Set ? allowed.has(action) : !!allowed && Object.hasOwn(allowed, action);

/**
 * Whether a console button works from its action alone, so it can go on the hotbar: an allowed action that names
 * no combatant, row or field.
 */
export function hotbarTool(button, allowed) {
  const action = button?.dataset?.action,
    data = Object.keys(button?.dataset ?? {}).filter(key => !["action", "tooltip", "tooltipDirection"].includes(key));
  return (
    !!action &&
    hasAction(allowed, action) &&
    data.every(key => /^sc2|^search|^focusKey$/.test(key)) &&
    !button.disabled &&
    button.getAttribute?.("aria-disabled") !== "true"
  );
}

/** A console tool that needs nothing but its own press can be dragged to the hotbar, where it becomes a macro. */
export function wireHotbarTools(root, allowed) {
  for (const tool of root?.querySelectorAll?.("button[data-action]") ?? []) {
    if (!hotbarTool(tool, allowed) || tool.draggable) continue;
    tool.draggable = true;
    tool.addEventListener("dragstart", event => {
      event.dataTransfer?.setData(
        "text/plain",
        JSON.stringify({ type: GC_TOOL_DRAG, action: tool.dataset.action, name: tool.textContent.trim() })
      );
    });
  }
}
