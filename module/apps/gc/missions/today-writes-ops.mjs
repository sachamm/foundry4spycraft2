/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Registers today's surviving writers (today-writes-core.mjs) as named operations, on every client. */
import { registerMissionOp } from "./ops.mjs";
import { TODAY_OPS } from "./today-writes-core.mjs";

for (const [name, definition] of Object.entries(TODAY_OPS)) registerMissionOp(name, definition);
