/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Registers today's surviving writers (today-writes-core.mjs) as named operations, on every client. */
import { registerMissionOp } from "./ops.mjs";
import { TODAY_OPS } from "./today-writes-core.mjs";
import { sceneEpoch } from "../state.mjs";

// `setDramatic` (and `setCaliber`, for its Caliber-rose mark) reads the scene period the lead GC is in when it applies the write, so a request from a scene that
// ended meanwhile is refused instead of writing over the new scene's state.
for (const [name, definition] of Object.entries(TODAY_OPS))
  registerMissionOp(
    name,
    name === "setDramatic" || name === "setCaliber"
      ? { ...definition, apply: (current, args) => definition.apply({ ...current, sceneEpoch: sceneEpoch() }, args) }
      : definition
  );
