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
  unlinkSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import { basename, join, resolve } from "node:path";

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

function normalizeFsPath(p) {
  const resolved = resolve(p).replace(/\\/g, "/");
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function resolveGitCommonDir(repoRoot) {
  try {
    const raw = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return raw ? normalizeFsPath(resolve(repoRoot, raw)) : null;
  } catch {
    return null;
  }
}

function readCompareOwner(worktreeDir) {
  const lockPath = `${worktreeDir}.lock`;
  if (existsSync(lockPath)) {
    try {
      const data = JSON.parse(readFileSync(lockPath, "utf8"));
      if (data && typeof data.repoRoot === "string") {
        return {
          repoRoot: normalizeFsPath(data.repoRoot),
          gitCommonDir: typeof data.gitCommonDir === "string" ? normalizeFsPath(data.gitCommonDir) : null,
          pid: Number.isInteger(data.pid) ? data.pid : null,
          lockPath
        };
      }
    } catch {}
  }

  // Fallback for crash windows or pre-lock checkouts: inspect .git's gitdir pointer.
  const dotGit = join(worktreeDir, ".git");
  let inferredCommonDir = null;
  if (existsSync(dotGit)) {
    try {
      const txt = readFileSync(dotGit, "utf8");
      const match = /^gitdir:\s*(.+)$/m.exec(txt);
      if (match) {
        const gitDir = normalizeFsPath(resolve(worktreeDir, match[1].trim()));
        const marker = "/worktrees/";
        const idx = gitDir.lastIndexOf(marker);
        if (idx > 0) inferredCommonDir = gitDir.slice(0, idx);
      }
    } catch {}
  }

  const nameMatch = /^sc2-bench-compare-\d+-(\d+)$/.exec(basename(worktreeDir));
  const pid = nameMatch ? Number(nameMatch[1]) : null;
  return inferredCommonDir ? { repoRoot: null, gitCommonDir: inferredCommonDir, pid, lockPath } : null;
}

/**
 * Sweep orphaned bench compare worktrees from os.tmpdir() and prune git's worktree list.
 * Verifies BOTH repository ownership and dead owning PID before deleting anything.
 */
export function pruneStaleCompareWorktrees(
  repoRoot,
  { tmpBase = os.tmpdir(), maxAgeMs = 15 * 60 * 1000, nowMs = Date.now(), isPidAlive = defaultIsPidAlive } = {}
) {
  const expectedRepo = normalizeFsPath(repoRoot);
  const expectedCommonDir = resolveGitCommonDir(repoRoot) ?? `${expectedRepo}/.git`;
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
      const owner = readCompareOwner(full);
      if (!owner) continue;
      const ownedByRepo =
        owner.repoRoot === expectedRepo || (owner.gitCommonDir !== null && owner.gitCommonDir === expectedCommonDir);
      if (!ownedByRepo) continue;
      if (owner.pid && isPidAlive(owner.pid)) continue;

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
      if (existsSync(owner.lockPath)) rmSync(owner.lockPath, { force: true });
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
  const lockPath = `${worktreeDir}.lock`;
  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      repoRoot: normalizeFsPath(repoRoot),
      gitCommonDir: resolveGitCommonDir(repoRoot) ?? `${normalizeFsPath(repoRoot)}/.git`,
      createdAt: Date.now()
    }),
    "utf8"
  );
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
    try {
      if (existsSync(lockPath)) rmSync(lockPath, { force: true });
    } catch {}
  };

  return { sha, worktreeDir, warnings, cleanup };
}
