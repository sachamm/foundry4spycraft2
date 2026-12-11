/**
 * Isolated temporary worktree and Windows-safe junction management for `bench:compare`.
 */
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
  unlinkSync
} from "node:fs";
import os from "node:os";
import { join } from "node:path";

const WORKTREE_PREFIX = "sc2-bench-compare-";

export function sha256File(filePath) {
  if (!existsSync(filePath)) return null;
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/**
 * Safely remove a directory junction or symlink without deleting anything inside its target.
 * @param {string} linkPath
 * @param {{ existsSync?: Function, lstatSync?: Function, unlinkSync?: Function, rmdirSync?: Function }} [fsOps]
 */
export function unlinkJunctionSafe(linkPath, fsOps = { existsSync, lstatSync, unlinkSync, rmdirSync }) {
  if (!fsOps.existsSync(linkPath)) return false;
  let stat;
  try {
    stat = fsOps.lstatSync(linkPath);
  } catch {
    return false;
  }
  if (!stat.isSymbolicLink()) {
    throw new Error(`Refusing to unlink non-symlink path: ${linkPath}`);
  }
  try {
    fsOps.unlinkSync(linkPath);
    return true;
  } catch (error) {
    if (error?.code === "EPERM" || error?.code === "EISDIR") {
      fsOps.rmdirSync(linkPath);
      return true;
    }
    throw error;
  }
}

/**
 * Sweep orphaned bench compare worktrees from os.tmpdir() and prune git's worktree list.
 * Only touches directories matching `sc2-bench-compare-*` older than `maxAgeMs`.
 */
export function pruneStaleCompareWorktrees(
  repoRoot,
  { tmpBase = os.tmpdir(), maxAgeMs = 15 * 60 * 1000, nowMs = Date.now() } = {}
) {
  try {
    execFileSync("git", ["worktree", "prune"], { cwd: repoRoot, stdio: "ignore" });
  } catch {}
  let entries;
  try {
    entries = readdirSync(tmpBase, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(WORKTREE_PREFIX)) continue;
    const full = join(tmpBase, entry.name);
    try {
      const stat = lstatSync(full);
      if (nowMs - stat.mtimeMs < maxAgeMs) continue;
      const nm = join(full, "node_modules");
      if (existsSync(nm)) {
        try {
          unlinkJunctionSafe(nm);
        } catch {}
      }
      try {
        execFileSync("git", ["worktree", "remove", "--force", full], { cwd: repoRoot, stdio: "ignore" });
      } catch {}
      if (existsSync(full)) rmSync(full, { recursive: true, force: true });
      removed += 1;
    } catch {}
  }
  return removed;
}

/**
 * Create a detached temporary worktree in os.tmpdir(), link node_modules via junction/symlink,
 * check package-lock.json hash parity, and register signal-safe cleanup.
 */
export function createCompareWorktree(repoRoot, ref, { tmpBase = os.tmpdir() } = {}) {
  const sha = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd: repoRoot,
    encoding: "utf8"
  }).trim();

  pruneStaleCompareWorktrees(repoRoot, { tmpBase });

  const suffix = `${Date.now()}-${process.pid}`;
  const worktreeDir = join(tmpBase, `${WORKTREE_PREFIX}${suffix}`);
  mkdirSync(worktreeDir, { recursive: true });
  // git worktree add requires a nonexistent or empty target; remove the placeholder or pass fresh subdir.
  rmSync(worktreeDir, { recursive: true, force: true });

  execFileSync("git", ["worktree", "add", "--detach", worktreeDir, sha], {
    cwd: repoRoot,
    stdio: "pipe"
  });

  const headNm = join(repoRoot, "node_modules");
  const tmpNm = join(worktreeDir, "node_modules");
  const warnings = [];
  let linked = false;

  if (existsSync(headNm) && !existsSync(tmpNm)) {
    const linkType = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(headNm, tmpNm, linkType);
    linked = true;
  }

  const headLockHash = sha256File(join(repoRoot, "package-lock.json"));
  const refLockHash = sha256File(join(worktreeDir, "package-lock.json"));
  if (headLockHash && refLockHash && headLockHash !== refLockHash) {
    warnings.push(
      `package-lock.json differs between HEAD (${headLockHash.slice(0, 8)}) and ${ref} (${refLockHash.slice(0, 8)}); junctioned HEAD node_modules may skew results.`
    );
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      if (linked && existsSync(tmpNm)) unlinkJunctionSafe(tmpNm);
    } catch {}
    try {
      execFileSync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: repoRoot,
        stdio: "ignore"
      });
    } catch {}
    try {
      if (existsSync(worktreeDir)) rmSync(worktreeDir, { recursive: true, force: true });
    } catch {}
  };

  return { sha, worktreeDir, warnings, cleanup };
}
