#!/usr/bin/env node
/**
 * Packages the system as Foundry installs it. Every workflow that publishes the system calls this, so the stable
 * release and the test build cannot drift apart in what they ship.
 *
 *   node tools/package.mjs <out-dir> <archive-name>     writes <out-dir>/<archive-name> and <out-dir>/system.json
 *
 * Run it after system.json is stamped and the compendium packs are built. It stages the bundled JavaScript and CSS
 * with the content listed below, zips that, unpacks the archive again and checks the unpacked copy: every file its
 * system.json names is there, every import reached from the entry resolves inside it, and the entry loads. The
 * system.json it writes beside the archive is the one inside the archive. Needs `zip` and `unzip` on the PATH.
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle, bundleCss } from "./bundle.mjs";
import { probeEntry } from "./lib/entry-probe.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The one stylesheet a package ships, in place of the stylesheets system.json lists in the repository. */
export const BUNDLED_STYLES = "styles/spycraft2.bundle.css";

/**
 * What ships as it stands in the repository. The bundled JavaScript and CSS, system.json and the data files under
 * module/ are added by stagePackage.
 */
export const PACKAGE_CONTENT = [
  "templates",
  "lang",
  "packs",
  "assets",
  "README.md",
  "LICENSING.md",
  "LICENSES",
  "CHANGELOG.md",
  "docs/sample-agents.md",
  "docs/sample-cast.md"
];

/** Inside the folders above, but for translators and not for Foundry. */
const LEFT_OUT = ["lang/text-template.json"];

const slashed = path => path.replaceAll("\\", "/");

/**
 * Writes the files of a package into `outDir`, which is emptied first. `omit` names entries of PACKAGE_CONTENT to
 * leave out, for tests that do not need the large folders.
 */
export async function stagePackage(outDir, { omit = [] } = {}) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(ROOT, "system.json"), "utf8"));
  manifest.styles = [BUNDLED_STYLES];
  writeFileSync(join(outDir, "system.json"), JSON.stringify(manifest, null, 2) + "\n");
  // Bundled into dist/ and copied from there, so the source maps name the sources as npm run bundle does and not by
  // a path through the temporary folder.
  const [js, css] = await Promise.all([bundle(), bundleCss()]);
  for (const warning of [...js.warnings, ...css.warnings]) console.warn(warning.text);
  const dist = join(ROOT, "dist");
  for (const rel of ["spycraft2.mjs", "spycraft2.mjs.map", "chunks", BUNDLED_STYLES])
    cpSync(join(dist, rel), join(outDir, rel), { recursive: true });
  // The bundle replaces module/*.mjs. Data files the code fetches at run time are the only part of module/ that ships.
  for (const entry of readdirSync(join(ROOT, "module"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith(".mjs")) continue;
    const rel = relative(ROOT, join(entry.parentPath, entry.name));
    mkdirSync(dirname(join(outDir, rel)), { recursive: true });
    copyFileSync(join(ROOT, rel), join(outDir, rel));
  }
  for (const rel of PACKAGE_CONTENT.filter(rel => !omit.includes(rel)))
    cpSync(join(ROOT, rel), join(outDir, rel), {
      recursive: true,
      filter: source => !LEFT_OUT.includes(slashed(relative(ROOT, source)))
    });
}

/**
 * Checks an unpacked package and throws with every problem found. Foundry refuses to load a system when a file its
 * manifest names is missing, and the browser resolves the entry's imports against the entry's own address, so each
 * of them has to be in the package. With `requirePacks: false` the compendium packs are not looked for.
 */
export async function checkPackage(packageDir, { requirePacks = true } = {}) {
  // esbuild reports paths against the real folder, which differs where the temporary folder is a link.
  const dir = realpathSync(packageDir);
  const manifest = JSON.parse(readFileSync(join(dir, "system.json"), "utf8"));
  const stat = rel => statSync(join(dir, rel), { throwIfNoEntry: false });
  const problems = [];

  const entries = [...(manifest.esmodules ?? [])];
  const listed = [
    ...entries,
    ...(manifest.scripts ?? []),
    ...(manifest.styles ?? []).map(style => style?.src ?? style),
    ...(manifest.languages ?? []).map(language => language.path)
  ];
  for (const rel of listed)
    if (!stat(rel)?.isFile()) problems.push(`system.json names ${rel}, which is not in the package.`);
  if (!entries.length) problems.push("system.json names no esmodules entry.");
  if (requirePacks)
    for (const pack of manifest.packs ?? []) {
      const rel = pack.path ?? `packs/${pack.name}`;
      if (!stat(rel)?.isDirectory() || !readdirSync(join(dir, rel)).length)
        problems.push(`system.json names the pack ${rel}, which is missing or empty. Run npm run build first.`);
    }

  // Walk every static and dynamic import from the entry. esbuild fails on one it cannot resolve.
  const present = entries.filter(rel => stat(rel)?.isFile());
  let modules = [];
  if (present.length) {
    const walked = await build({
      absWorkingDir: dir,
      entryPoints: present.map(rel => join(dir, rel)),
      bundle: true,
      splitting: true,
      format: "esm",
      outdir: join(dir, "import-check"),
      write: false,
      metafile: true,
      logLevel: "silent"
    }).catch(error => error);
    if (!walked.metafile) {
      for (const error of walked.errors ?? [{ text: String(walked) }])
        problems.push(`${error.location?.file ?? "The entry"}: ${error.text}`);
    } else {
      modules = Object.keys(walked.metafile.inputs);
      for (const [importer, input] of Object.entries(walked.metafile.inputs)) {
        if (importer.startsWith("../") || resolve(dir, importer) === importer)
          problems.push(`${importer} is imported from outside the package.`);
        for (const { path, original } of input.imports) {
          // A browser adds no extension and looks in no folder index, so the specifier has to be the file itself.
          if (posix.join(posix.dirname(importer), original ?? "") !== path)
            problems.push(`${importer} imports "${original}", which a browser does not resolve to ${path}.`);
        }
      }
    }
  }

  // Nothing above is missing, so load it: as a GC, which also brings in both lazy chunks.
  if (!problems.length)
    for (const rel of entries) {
      try {
        const loaded = probeEntry(join(dir, rel), "gm");
        if (!loaded.calls.includes("once:init")) problems.push(`${rel} loaded without registering its init hook.`);
        if (!loaded.gmChunkLoaded) problems.push(`${rel} did not load its GC chunk.`);
        if (!loaded.lazyUiLoaded) problems.push(`${rel} did not load its deferred sheet-action chunk.`);
      } catch (error) {
        problems.push(`${rel} does not load from the package:\n${error.message.trim()}`);
      }
    }

  if (problems.length) throw new Error(`The package would not load in Foundry:\n- ${problems.join("\n- ")}`);
  return { listed, modules };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw new Error(`Packaging needs ${command} on the PATH: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ended with status ${result.status}.`);
}

/** Stages, zips, unpacks and checks. Writes the archive and the system.json inside it to `outDir`. */
export async function packageSystem(outDir, archiveName) {
  if (resolve(outDir) === resolve(ROOT))
    throw new Error("The output folder cannot be the repository root: its system.json is the source.");
  if (basename(archiveName) !== archiveName || !archiveName.endsWith(".zip"))
    throw new Error(`The archive name must be a file name ending in .zip: ${archiveName}`);
  const work = mkdtempSync(join(tmpdir(), "sc2-package-"));
  try {
    const staged = join(work, "staged");
    const unpacked = join(work, "unpacked");
    await stagePackage(staged);
    mkdirSync(outDir, { recursive: true });
    const archive = resolve(outDir, archiveName);
    // zip adds to an archive that is already there, which would keep files this build no longer has.
    rmSync(archive, { force: true });
    run("zip", ["-r", "-q", archive, ...readdirSync(staged)], { cwd: staged });
    run("unzip", ["-q", archive, "-d", unpacked]);
    const checked = await checkPackage(unpacked);
    copyFileSync(join(unpacked, "system.json"), join(outDir, "system.json"));
    return { archive, ...checked };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [outDir, archiveName] = process.argv.slice(2);
  if (!outDir || !archiveName) {
    console.error("Usage: node tools/package.mjs <out-dir> <archive-name>");
    process.exit(2);
  }
  try {
    const { archive, listed, modules } = await packageSystem(outDir, archiveName);
    console.log(
      `${archive} written. Unpacked again, it holds the ${listed.length} files system.json names and all ` +
        `${modules.length} modules the entry imports, and the entry loads.`
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
