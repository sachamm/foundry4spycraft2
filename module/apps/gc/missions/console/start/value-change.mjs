/**
 * What the Start dialog does when a value button's hidden field changes (no imports, so a layout test can load it).
 * A figure typed means the GC wants it applied, so the line's tick (`do.<name>`) is ticked; Clear leaves the tick as
 * it is. Returns the selector the redraw focuses: the figure itself, since a hidden field cannot hold focus.
 */
export function valueFieldChanged(body, field) {
  const name = field?.name;
  if (field?.type !== "hidden" || !name || !field.closest?.(".gc-value-wrap")) return null;
  const key = globalThis.CSS?.escape ? CSS.escape(name) : name,
    box = body?.querySelector?.(`[name="do.${key}"]`);
  if (box && field.value !== "") box.checked = true;
  return `.gc-value-wrap[data-value-for="${key}"] [data-value-button]`;
}
