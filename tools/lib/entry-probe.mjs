import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHILD = fileURLToPath(new URL("./entry-probe-child.mjs", import.meta.url));

/**
 * Loads an entry file in a fresh process with stand-ins for Foundry's globals and returns what entry-probe-child.mjs
 * reports. Mode "gm" also runs the ready hooks as a GC and a deferred sheet action, which loads both lazy chunks;
 * "gm-relay" answers one player relay query. Throws with the process's error output when the entry does not load.
 */
export function probeEntry(entry, mode = "") {
  const args = mode ? [CHILD, pathToFileURL(entry).href, mode] : [CHILD, pathToFileURL(entry).href];
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr || `The probe of ${entry} ended with status ${run.status}.`);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}
