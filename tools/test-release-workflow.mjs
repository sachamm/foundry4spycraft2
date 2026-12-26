import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The stable manifest URL is releases/latest/download/system.json, so a release must not become public (and with
// that "latest") before it has its manifest and archive. These read the workflow as text: nothing here runs it.
const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8").replace(
  /\r\n/g,
  "\n"
);
const withoutComments = workflow.replace(/^[ \t]*#.*$/gm, "");
const triggers = withoutComments.slice(withoutComments.indexOf("\non:"), withoutComments.indexOf("\npermissions:"));
const steps = withoutComments
  .slice(withoutComments.indexOf("    steps:"))
  .split(/\n(?= {6}- )/)
  .slice(1);
const stepWith = pattern => steps.findIndex(step => pattern.test(step));
const testBuild = readFileSync(new URL("../.github/workflows/test-build.yml", import.meta.url), "utf8")
  .replace(/\r\n/g, "\n")
  .replace(/^[ \t]*#.*$/gm, "");

test("the release workflow starts from a pushed tag, not from a release that is already public", () => {
  assert.match(triggers, /\n {2}push:\n {4}tags:\n {6}- "v\[0-9\]\*"\n/);
  assert.doesNotMatch(triggers, /release:|published/);
  assert.doesNotMatch(withoutComments, /github\.event\.release/, "nothing may depend on a published release's event");
});

test("a release is only ever created as a draft", () => {
  const creates = withoutComments.split("\n").filter(line => /gh release create/.test(line));
  assert.ok(creates.length > 0, "expected the workflow to create the draft when none was saved by hand");
  for (const line of creates) assert.match(line, /--draft\b(?!=)/, line.trim());
});

test("publishing is the last step, after the assets are attached and confirmed", () => {
  const publishing = steps.filter(step => /--draft=false/.test(step));
  assert.equal(publishing.length, 1, "exactly one step makes the release public");
  const publish = stepWith(/--draft=false/);
  assert.equal(publish, steps.length - 1, "no step runs after the one that publishes");
  const upload = stepWith(/gh release upload/);
  assert.ok(upload >= 0 && upload < publish, "the assets go up in an earlier step");
  for (const asset of ["system.json", "spycraft2.zip", "SHA256SUMS.txt"]) {
    assert.match(steps[upload], new RegExp(`gh release upload[^\\n]*${asset.replace(".", "\\.")}`), asset);
    assert.ok(steps[publish].includes(asset), `the publishing step confirms ${asset} before it publishes`);
  }
  // Within the publishing step, the check for missing assets comes before the edit that publishes.
  assert.ok(
    steps[publish].indexOf("exit 1") >= 0 && steps[publish].indexOf("exit 1") < steps[publish].indexOf("--draft=false")
  );
  // Every earlier step leaves the release a draft: none of them publishes, marks latest, or edits the release.
  for (const step of steps.slice(0, publish)) assert.doesNotMatch(step, /gh release edit|--latest\b/);
});

test("a stable tag is marked latest only when no newer stable release is published", () => {
  const publish = steps[stepWith(/--draft=false/)];
  assert.match(publish, /--latest="\$LATEST"/);
  assert.doesNotMatch(publish, /--latest(=true)?\b(?!=)/, "never forced to latest without the comparison");
  assert.match(publish, /LATEST=false\n/, "latest starts off false");
  assert.match(publish, /select\(\.draft == false and \.prerelease == false\)/);
  assert.match(publish, /sort -V \| tail -n 1/);
  assert.ok(publish.indexOf("sort -V") < publish.indexOf("--draft=false"));
});

test("the archive is uploaded before the manifest that points at it", () => {
  const uploads = withoutComments.split("\n").filter(line => /gh release upload/.test(line));
  const archive = uploads.findIndex(line => line.includes("spycraft2.zip"));
  const manifest = uploads.findIndex(line => line.includes("system.json"));
  assert.ok(archive >= 0 && manifest > archive);
});

// Releases are immutable once published: files cannot be added or replaced, and a deleted release's tag cannot be reused.
test("a tag that is already published stops the run before anything is uploaded", () => {
  const attach = steps[stepWith(/gh release upload/)];
  const published = attach.slice(attach.indexOf("\n            published)"), attach.indexOf("\n            *)"));
  assert.match(published, /::error::/);
  assert.match(published, /\n\s+exit 1\n\s+;;/);
  assert.ok(attach.indexOf("published)") < attach.indexOf("gh release upload"));
});

test("the test build never creates its rolling release, and checks it can still be changed before building", () => {
  assert.doesNotMatch(testBuild, /gh release create/, "a release created now is locked as soon as it is published");
  const check = testBuild.indexOf('releases/tags/${TEST_TAG}" --jq .immutable');
  assert.ok(check >= 0, "expected a lookup of the rolling release");
  assert.ok(check < testBuild.indexOf("actions/checkout"), "the lookup runs before the build");
  const guard = testBuild.slice(check, testBuild.indexOf("actions/checkout"));
  assert.equal(guard.match(/\n\s+exit 1\n/g)?.length, 2, "a failed lookup and an immutable release both stop the run");
  assert.match(guard, /\[ "\$IMMUTABLE" != "false" \]/);
});
