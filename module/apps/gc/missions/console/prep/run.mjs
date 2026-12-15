/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { missionOp } from "../../ops.mjs";

/** Run a named operation; a refusal becomes the notice the caller shows. Returns the operation's own result. */
export async function runPlanOp(name, args) {
  const answer = await missionOp(name, args);
  if (!answer?.ok) throw new Refusal(answer?.message || loc`That change could not be made.`);
  return answer.result ?? null;
}
