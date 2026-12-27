import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkVersion, isAbove, LAST_ROLLING_VERSION, publishManifest } from "./publish-test-manifest.mjs";

const BRANCH = "refs/heads/test-manifest";
const manifest = version => JSON.stringify({ id: "spycraft2", version, name: "naïve" }, null, 2) + "\n";
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A bare remote and a clone of it, which is what the workflow's checkout is. Removed when the test ends. */
function repositories(t) {
  const root = mkdtempSync(join(tmpdir(), "sc2-test-manifest-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const remote = join(root, "remote.git");
  const clone = join(root, "clone");
  git(root, "init", "--quiet", "--bare", remote);
  git(root, "init", "--quiet", clone);
  git(clone, "remote", "add", "origin", remote);
  const live = () => JSON.parse(git(remote, "show", `${BRANCH}:system.json`)).version;
  return { remote, clone, live };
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

test("a later build moves the manifest on, from a checkout that has never seen the branch", t => {
  const { remote, clone, live } = repositories(t);
  const first = publishManifest(manifest("0.11.0.16"), clone);
  const other = join(clone, "..", "other");
  git(remote, "init", "--quiet", other);
  git(other, "remote", "add", "origin", remote);
  const second = publishManifest(manifest("0.11.0.18"), other);
  assert.equal(live(), "0.11.0.18");
  assert.equal(git(remote, "rev-parse", `${second}^`), first, "the history is kept");
  assert.equal(git(remote, "show", `${BRANCH}:system.json`), manifest("0.11.0.18").trim(), "written byte for byte");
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
