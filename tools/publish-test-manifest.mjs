#!/usr/bin/env node
/**
 * Keeps the system.json that test installs update from. It lives alone on the branch test-manifest, so its address
 * never changes while every test build gets a release of its own. .github/workflows/test-build.yml runs this; see
 * docs/test-install.md.
 *
 *   node tools/publish-test-manifest.mjs check <version>        fails unless <version> is above the published one
 *   node tools/publish-test-manifest.mjs publish <system.json>  makes that file the published manifest
 *
 * Both work on the "origin" of the repository in the current folder. The branch only ever moves forward to a higher
 * version and is never force-pushed: a run that lost a race fails, and the manifest stays as the other run left it.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BRANCH = "test-manifest";
const REF = `refs/heads/${BRANCH}`;

/** The last build on the old rolling test-build release. The first build on the branch has to be above it. */
export const LAST_ROLLING_VERSION = "0.11.0.15";

const README = `# Test build manifest

\`system.json\` here points Foundry at the newest test build of the spycraft2 system. The Test build workflow writes this
branch; do not edit it by hand or delete it, because test installs update from it. See \`docs/test-install.md\` on \`main\`.
`;

/** Whether version `a` is above `b`, number by number, which is how Foundry compares versions made only of numbers. */
export function isAbove(a, b) {
  const [left, right] = [a, b].map(version => {
    if (!/^\d+(\.\d+)+$/.test(version ?? "")) throw new Error(`"${version}" is not a version made only of numbers.`);
    return version.split(".").map(Number);
  });
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? -1) - (right[i] ?? -1);
    if (difference) return difference > 0;
  }
  return false;
}

function git(cwd, args, { input, allow = [0], env } = {}) {
  const result = spawnSync("git", args, { cwd, input, encoding: "utf8", env: { ...process.env, ...env } });
  if (result.error) throw result.error;
  if (!allow.includes(result.status))
    throw new Error(`git ${args[0]} ended with status ${result.status}: ${result.stderr.trim()}`);
  return { status: result.status, output: result.stdout };
}

/** The published version and the commit that holds it. A lookup that fails throws; it is never "nothing there yet". */
function published(cwd) {
  // Status 2 is git's answer for "the remote replied and has no such branch".
  const { status } = git(cwd, ["ls-remote", "--exit-code", "origin", REF], { allow: [0, 2] });
  if (status === 2) return { version: LAST_ROLLING_VERSION, commit: null };
  git(cwd, ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", REF]);
  const commit = git(cwd, ["rev-parse", "FETCH_HEAD"]).output.trim();
  return { version: JSON.parse(git(cwd, ["show", `${commit}:system.json`]).output).version, commit };
}

/** Throws unless `version` is above the published one. Returns the commit of the published manifest, if any. */
export function checkVersion(version, cwd = process.cwd()) {
  const current = published(cwd);
  if (!isAbove(version, current.version))
    throw new Error(
      `Test build ${version} is not above ${current.version}, the newest one, so Foundry would not offer it as an ` +
        "update. Start a new run instead of re-running an old one, from a branch whose system.json version is current."
    );
  return current.commit;
}

/** Makes the text of a stamped system.json the published manifest. Returns the new commit. */
export function publishManifest(text, cwd = process.cwd()) {
  const { version } = JSON.parse(text);
  const parent = checkVersion(version, cwd);
  const blob = content => git(cwd, ["hash-object", "-w", "--stdin"], { input: content }).output.trim();
  const tree = git(cwd, ["mktree"], {
    input: `100644 blob ${blob(README)}\tREADME.md\n100644 blob ${blob(text)}\tsystem.json\n`
  }).output.trim();
  const name = "github-actions[bot]";
  const email = "41898282+github-actions[bot]@users.noreply.github.com";
  const commit = git(cwd, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", `Test build ${version}`], {
    env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }
  }).output.trim();
  // Not forced, so the remote refuses it if the branch moved, or was created, since it was read above.
  git(cwd, ["push", "--quiet", "origin", `${commit}:${REF}`]);
  return commit;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [command, value] = process.argv.slice(2);
  try {
    if (command === "check" && value) {
      checkVersion(value);
      console.log(`${value} is above the published test build.`);
    } else if (command === "publish" && value) {
      console.log(`${BRANCH} is now at ${publishManifest(readFileSync(value, "utf8"))}.`);
    } else {
      console.error("Usage: node tools/publish-test-manifest.mjs check <version> | publish <system.json>");
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${error.message.replace(/[\r\n]+/g, " ")}` : error.message);
    process.exitCode = 1;
  }
}
