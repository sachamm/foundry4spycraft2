/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Maps folders for the Campaign view (plan 4.4), through the maps workstream's `maps.mjs`, which every function here
 * takes as an argument so the Node tests need no Foundry.
 */
import { loc } from "../../../../../i18n.mjs";

/**
 * After Duplicate of a filed mission, with the tick on: bring the source's maps folder out of Filed and link it to
 * the copy. The offer is read again first: if another GC changed the source's folder (or the offer) while the dialog
 * was open, nothing is moved. @returns {Promise<string|null>} a warning for the GC, or null when the folder moved
 */
export async function unfileForCopy(maps, run, { sourceId, folderId, copy }) {
  const now = maps.unfileMapsFor(sourceId);
  if (!now.offered || now.folderId !== folderId)
    return loc`${copy.name} was made without its maps folder: the source's folder changed meanwhile. Pick one in Mission details.`;
  if (!(await maps.moveMapsFolderOutOfFiled(folderId)))
    return loc`The maps folder stayed in Filed; pick one for ${copy.name} in Mission details.`;
  const result = await run("setMapsFolder", { journalId: copy.id, folderId });
  if (result?.ok) return null;
  // The folder is already out of Filed: say so, so the GC links it by hand.
  if (result?.cancelled)
    return loc`The maps folder left Filed, but ${copy.name} may not link it yet. Check it in Mission details.`;
  return result?.message || loc`${copy.name} was made without its maps folder.`;
}

/**
 * Mission details' maps folder: send `setMapsFolder` only when the GC changed it, and refuse when another GC changed
 * it while the dialog was open (`reread` gives the stored folder now). Accepted limit: a change landing between the
 * re-read and the request is not caught, since `setMapsFolder` takes no expected folder.
 * @returns {Promise<"unchanged"|"saved"|"cancelled"|{ refused: string }>}
 */
export async function sendMapsFolder(run, reread, { journalId, name, before, picked }) {
  const now = picked === null ? before : picked || null;
  if (now === before) return "unchanged";
  if ((reread() ?? null) !== before)
    return { refused: loc`${name}'s maps folder was changed while the dialog was open. Open it again.` };
  const result = await run("setMapsFolder", { journalId, folderId: now });
  if (result?.cancelled) return "cancelled";
  if (!result?.ok) return { refused: result?.message || loc`The change could not be made (${result?.status ?? "?"}).` };
  return "saved";
}
