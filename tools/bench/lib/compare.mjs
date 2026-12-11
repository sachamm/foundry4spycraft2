/** Isolated temp worktree and Windows-safe junction helper for `bench:compare`. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import { basename, join, resolve } from "node:path";

const WORKTREE_PREFIX = "sc2-bench-compare-";
const ignoreErr = fn => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};
const normPath = p => {
  const r = resolve(p).replace(/\\/g, "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
};
const gitCommonDir = cwd =>
  ignoreErr(() => {
    const raw = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return raw ? normPath(resolve(cwd, raw)) : null;
  }) ?? null;

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export const sha256File = filePath =>
  existsSync(filePath) ? createHash("sha256").update(readFileSync(filePath)).digest("hex") : null;

export function unlinkJunctionSafe(linkPath, fsOps = { existsSync, lstatSync, unlinkSync, rmdirSync }) {
  if (!fsOps.existsSync(linkPath)) return false;
  const stat = ignoreErr(() => fsOps.lstatSync(linkPath));
  if (!stat) return false;
  if (!stat.isSymbolicLink()) throw new Error(`Refusing to unlink non-symlink path: ${linkPath}`);
  try {
    fsOps.unlinkSync(linkPath);
    return true;
  } catch (err) {
    if (err?.code === "EPERM" || err?.code === "EISDIR") {
      fsOps.rmdirSync(linkPath);
      return true;
    }
    throw err;
  }
}

function readCompareOwner(worktreeDir) {
  const lockPath = `${worktreeDir}.lock`;
  const data = existsSync(lockPath) ? ignoreErr(() => JSON.parse(readFileSync(lockPath, "utf8"))) : null;
  if (data && typeof data.repoRoot === "string") {
    return {
      repoRoot: normPath(data.repoRoot),
      gitCommonDir: typeof data.gitCommonDir === "string" ? normPath(data.gitCommonDir) : null,
      pid: Number.isInteger(data.pid) ? data.pid : null,
      lockPath
    };
  }
  const dotGit = join(worktreeDir, ".git");
  const txt = existsSync(dotGit) ? ignoreErr(() => readFileSync(dotGit, "utf8")) : null;
  const match = txt ? /^gitdir:\s*(.+)$/m.exec(txt) : null;
  if (!match) return null;
  const gitDir = normPath(resolve(worktreeDir, match[1].trim()));
  const idx = gitDir.lastIndexOf("/worktrees/");
  if (idx <= 0) return null;
  const pidMatch = /^sc2-bench-compare-\d+-(\d+)$/.exec(basename(worktreeDir));
  return { repoRoot: null, gitCommonDir: gitDir.slice(0, idx), pid: pidMatch ? Number(pidMatch[1]) : null, lockPath };
}

/** Sweep orphaned compare worktrees for this repo only after verifying ownership and dead PID. */
export function pruneStaleCompareWorktrees(
  repoRoot,
  { tmpBase = os.tmpdir(), maxAgeMs = 15 * 60 * 1000, nowMs = Date.now(), isPidAlive = defaultIsPidAlive } = {}
) {
  const expRepo = normPath(repoRoot);
  const expCommon = gitCommonDir(repoRoot) ?? `${expRepo}/.git`;
  ignoreErr(() => execFileSync("git", ["worktree", "prune"], { cwd: repoRoot, stdio: "ignore" }));
  const entries = ignoreErr(() => readdirSync(tmpBase, { withFileTypes: true })) ?? [];
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(WORKTREE_PREFIX)) continue;
    const full = join(tmpBase, entry.name);
    ignoreErr(() => {
      const owner = readCompareOwner(full);
      if (!owner) return;
      if (owner.repoRoot !== expRepo && owner.gitCommonDir !== expCommon) return;
      if ((owner.pid && isPidAlive(owner.pid)) || nowMs - lstatSync(full).mtimeMs < maxAgeMs) return;
      const nm = join(full, "node_modules");
      if (existsSync(nm)) ignoreErr(() => unlinkJunctionSafe(nm));
      ignoreErr(() => execFileSync("git", ["worktree", "remove", "--force", full], { cwd: repoRoot, stdio: "ignore" }));
      if (existsSync(full)) rmSync(full, { recursive: true, force: true });
      if (existsSync(owner.lockPath)) rmSync(owner.lockPath, { force: true });
      removed += 1;
    });
  }
  return removed;
}

/** Create detached temp worktree in os.tmpdir(), link node_modules, verify lockfile, and return cleanup(). */
export function createCompareWorktree(repoRoot, ref, { tmpBase = os.tmpdir() } = {}) {
  const sha = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: "utf8"
  }).trim();
  pruneStaleCompareWorktrees(repoRoot, { tmpBase });
  const worktreeDir = join(tmpBase, `${WORKTREE_PREFIX}${Date.now()}-${process.pid}`);
  const lockPath = `${worktreeDir}.lock`;
  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      repoRoot: normPath(repoRoot),
      gitCommonDir: gitCommonDir(repoRoot) ?? `${normPath(repoRoot)}/.git`,
      createdAt: Date.now()
    }),
    "utf8"
  );
  mkdirSync(worktreeDir, { recursive: true });
  rmSync(worktreeDir, { recursive: true, force: true });
  execFileSync("git", ["worktree", "add", "--detach", worktreeDir, sha], { cwd: repoRoot, stdio: "pipe" });

  const headNm = join(repoRoot, "node_modules");
  const tmpNm = join(worktreeDir, "node_modules");
  const warnings = [];
  let linked = false;
  if (existsSync(headNm) && !existsSync(tmpNm)) {
    symlinkSync(headNm, tmpNm, process.platform === "win32" ? "junction" : "dir");
    linked = true;
  }
  const hHash = sha256File(join(repoRoot, "package-lock.json"));
  const rHash = sha256File(join(worktreeDir, "package-lock.json"));
  if (hHash && rHash && hHash !== rHash) {
    warnings.push(
      `package-lock.json differs between HEAD (${hHash.slice(0, 8)}) and ${ref} (${rHash.slice(0, 8)}); junctioned HEAD node_modules may skew results.`
    );
  }
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (linked && existsSync(tmpNm)) ignoreErr(() => unlinkJunctionSafe(tmpNm));
    ignoreErr(() =>
      execFileSync("git", ["worktree", "remove", "--force", worktreeDir], { cwd: repoRoot, stdio: "ignore" })
    );
    ignoreErr(() => existsSync(worktreeDir) && rmSync(worktreeDir, { recursive: true, force: true }));
    ignoreErr(() => existsSync(lockPath) && rmSync(lockPath, { force: true }));
  };
  return { sha, worktreeDir, warnings, cleanup };
}
