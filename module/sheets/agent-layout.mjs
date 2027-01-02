/** Keep Play beside the map, while retaining each view's user-resized width. */
export function updateAgentLayout(element, context, sheet) {
  const mode = context.editMode ? "edit" : "play",
    previous = sheet._sc2LayoutMode;
  if (mode === previous) return;
  const current = sheet.position?.width;
  sheet._sc2ViewWidths ??= {};
  if (previous && Number.isFinite(current)) sheet._sc2ViewWidths[previous] = current;
  const wanted =
    sheet._sc2ViewWidths[mode] ??
    // A sheet first opened for building at a width remembered from a Play view (one size is kept per sheet kind)
    // opens at the building width: at 640 its rail and tabs stack and the steps fall below the fold.
    (previous
      ? mode === "play"
        ? 640
        : 860
      : mode === "play" && current === 860
        ? 640
        : mode === "edit" && Number.isFinite(current) && current < 760
          ? 860
          : current);
  const viewport = element.ownerDocument?.defaultView?.innerWidth;
  if (Number.isFinite(wanted)) {
    const width = Number.isFinite(viewport) ? Math.min(wanted, Math.max(0, viewport - 24)) : wanted;
    const left = sheet.position?.left;
    const clampLeft = Number.isFinite(left) && Number.isFinite(viewport) && left + width > viewport;
    if (width !== current || clampLeft) {
      sheet.setPosition?.({
        width,
        ...(clampLeft ? { left: Math.max(12, viewport - width - 12) } : {})
      });
    }
  }
  sheet._sc2LayoutMode = mode;
  if (previous === "edit" && mode === "play")
    for (const pane of element.querySelectorAll?.('.window-content, .sheet-rail, section.tab[data-tab="play"]') ?? []) {
      pane.scrollTop = 0;
      pane.scrollLeft = 0;
    }
}
