/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Redraw the GC Console (sidebar tab and/or popped-out window), however it was opened. */
export function renderGCConsole() {
  const primary = globalThis.ui?.gc ?? null,
    popout = primary?.popout ?? null,
    saved = globalThis.game?.spycraft2?.gc?.console ?? null;
  // `AbstractSidebarTab#render` already redraws `this.popout` when rendered, so avoid redrawing it twice.
  if (primary?.rendered) {
    if (primary.active !== false) primary.render(false);
    else {
      primary._sc2Stale = true;
      if (popout?.rendered) popout.render(false);
    }
  } else if (popout?.rendered) popout.render(false);
  if (saved && saved !== primary && saved !== popout && saved.rendered !== false) {
    if (saved.active !== false || saved.isPopout) saved.render?.(false);
    else saved._sc2Stale = true;
  }
}
