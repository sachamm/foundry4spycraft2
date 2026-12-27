import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkVersion, isAbove, LAST_ROLLING_VERSION, publishManifest } from "./publish-test-manifest.mjs";

const BRANCH = "refs/heads/test-manifest";
const manifest = version => JSON.stringify({ id: "spycraft2", version, name: "naïve" }, null, 2) + "\n";
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A bare remote and a clone of it, by file: address so that --depth applies as it does on GitHub. */
function repositories(t) {
  const root = mkdtempSync(join(tmpdir(), "sc2-test-manifest-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const remote = join(root, "remote.git");
  git(root, "init", "--quiet", "--bare", remote);
  const newClone = name => {
    const clone = join(root, name);
    git(root, "init", "--quiet", clone);
    git(clone, "remote", "add", "origin", pathToFileURL(remote).href);
    return clone;
  };
  const live = () => JSON.parse(git(remote, "show", `${BRANCH}:system.json`)).version;
  return { remote, clone: newClone("clone"), newClone, live };
}

test("versions compare number by number", () => {
  assert.ok(isAbove("0.11.0.16", "0.11.0.15"));
  assert.ok(isAbove("0.11.0.100", "0.11.0.99"));
  assert.ok(isAbove("0.12.0.17", "0.11.0.99"));
  assert.ok(isAbove("0.11.0.16", "0.11.0"));
  assert.ok(!isAbove("0.11.0.15", "0.11.0.15"));
  assert.ok(!isAbove("0.10.0.99", "0.11.0.15"));
  assert.throws(() => isAbove("0.12.0-rc.1.17", "0.11.0.15"), /only of numbers/);
  assert.throws(() => isAbove(undefined, "0.11.0.15"), /only of numbers/);
});

test("the first build creates the branch, and has to be above the last rolling build", t => {
  const { remote, clone, live } = repositories(t);
  assert.throws(() => publishManifest(manifest(LAST_ROLLING_VERSION), clone), /is not above 0\.11\.0\.15/);
  assert.equal(git(remote, "for-each-ref"), "", "nothing was pushed");
  publishManifest(manifest("0.11.0.16"), clone);
  assert.equal(live(), "0.11.0.16");
  assert.deepEqual(git(remote, "ls-tree", "-r", "--name-only", BRANCH).split("\n"), ["README.md", "system.json"]);
});

test("later builds move the manifest on, each from a fresh checkout that fetches only the newest commit", t => {
  const { remote, clone, newClone, live } = repositories(t);
  const commits = [publishManifest(manifest("0.11.0.16"), clone)];
  for (const version of ["0.11.0.17", "0.11.0.19"]) {
    const next = newClone(version);
    commits.push(publishManifest(manifest(version), next));
    assert.equal(live(), version);
    assert.equal(git(remote, "show", `${BRANCH}:system.json`), manifest(version).trim());
    assert.ok(existsSync(join(next, ".git", "shallow")), "the push came from a shallow checkout");
  }
  assert.deepEqual(git(remote, "rev-list", BRANCH).split("\n"), commits.reverse(), "the history is kept");
});

test("a run that loses a race to another one fails and leaves the other's manifest", t => {
  const { remote, clone, newClone, live } = repositories(t);
  publishManifest(manifest("0.11.0.16"), clone);
  const newer = publishManifest(manifest("0.11.0.18"), clone);
  git(remote, "update-ref", BRANCH, `${newer}^`);
  // The hook runs after this push has read the remote's branch and before it sends anything.
  const late = newClone("late");
  const hooks = join(late, "race-hooks");
  mkdirSync(hooks);
  const target = remote.replaceAll("\\", "/");
  writeFileSync(join(hooks, "pre-push"), `#!/bin/sh\ngit --git-dir="${target}" update-ref ${BRANCH} ${newer}\n`, {
    mode: 0o755
  });
  git(late, "config", "core.hooksPath", hooks);
  assert.throws(() => publishManifest(manifest("0.11.0.17"), late), /git push ended with status 1/);
  assert.equal(live(), "0.11.0.18");
});

test("an older or repeated build is refused and the manifest stays", t => {
  const { clone, live } = repositories(t);
  publishManifest(manifest("0.11.0.18"), clone);
  for (const version of ["0.11.0.17", "0.11.0.18", "0.10.0.19"]) {
    assert.throws(() => checkVersion(version, clone), /is not above 0\.11\.0\.18/, version);
    assert.throws(() => publishManifest(manifest(version), clone), /is not above 0\.11\.0\.18/, version);
  }
  assert.equal(live(), "0.11.0.18");
});

test("a remote that cannot be read stops the run instead of looking like a first build", t => {
  const { clone } = repositories(t);
  git(clone, "remote", "set-url", "origin", join(clone, "missing.git"));
  assert.throws(() => checkVersion("0.11.0.16", clone), /git ls-remote ended with status 128/);
});
