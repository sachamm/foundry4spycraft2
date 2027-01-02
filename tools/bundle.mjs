#!/usr/bin/env node
/**
 * Builds the release form of the system's JavaScript and CSS: minified ESM entry + lazy chunks (for GC Console,
 * migrations, browser, and on-demand workflows) plus a single minified stylesheet.
 *
 *   npm run bundle            writes dist/spycraft2.mjs, dist/chunks/*, source maps, and dist/styles/spycraft2.bundle.css
 *
 * Development and the tests use the modules and styles as they are; system.json keeps pointing at spycraft2.mjs and
 * the individual stylesheets. tools/package.mjs packages the bundled outputs and leaves module/*.mjs out, so
 * clients download and parse a fraction of the code on world load while source maps preserve original stack frames.
 */
import { build, transform } from "esbuild";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPrecompiledTemplates } from "./build-templates.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Intentional code-splitting boundaries kept as real dynamic `import()` chunks. */
const LAZY_CHUNK_RE = /(?:gm-bootstrap|lazy-ui|tpl-agent|tpl-ui|tpl-tabs|tpl-gc)\.mjs$/;

/**
 * Convert cycle-breaking dynamic `import("./...")` calls that are NOT intentional lazy chunk boundaries into static
 * namespace imports wrapped in `Promise.resolve(...)` so esbuild does not fracture startup into dozens of tiny chunks.
 */
const inlineNonLazyDynamicImports = {
  name: "inline-non-lazy-dynamic-imports",
  setup(b) {
    b.onLoad({ filter: /\.mjs$/ }, args => {
      const code = readFileSync(args.path, "utf8");
      if (!code.includes("import(")) return null;
      const imports = new Map();
      let idx = 0;
      const replaced = code.replace(
        /\/\*[\s\S]*?\*\/|(?:^|[^\S\r\n])\/\/[^\n]*|\bimport\(\s*(["'])(\.{1,2}\/[^"']+)\1\s*\)/gm,
        (match, _quote, spec) => {
          if (!spec || LAZY_CHUNK_RE.test(spec)) return match;
          let id = imports.get(spec);
          if (!id) {
            id = `__sc2_dyn_${idx++}`;
            imports.set(spec, id);
          }
          return `Promise.resolve(${id})`;
        }
      );
      if (!imports.size) return null;
      const header =
        [...imports.entries()].map(([spec, id]) => `import * as ${id} from ${JSON.stringify(spec)};`).join("\n") + "\n";
      return { contents: header + replaced, loader: "js" };
    });
  }
};

/**
 * Replace the 2-line dev-mode stubs `module/templates/tpl-*.mjs` with build-time precompiled Handlebars specs
 * directly in memory so precompiled template code ships in `dist/chunks/` without committing generated JS to Git.
 */
function makePrecompiledTemplatesPlugin() {
  let outputsPromise = null;
  return {
    name: "virtual-precompiled-templates",
    setup(b) {
      b.onLoad({ filter: /module[\\/]templates[\\/]tpl-(agent|ui|tabs|gc)\.mjs$/ }, async args => {
        const match = args.path.match(/tpl-(agent|ui|tabs|gc)\.mjs$/);
        if (!match) return null;
        outputsPromise ??= Promise.resolve().then(() => buildPrecompiledTemplates({ write: false }).outputs);
        const outputs = await outputsPromise;
        const contents = outputs[`module/templates/tpl-${match[1]}.mjs`];
        return contents ? { contents, loader: "js" } : null;
      });
    }
  };
}

/**
 * Bundle the entry module into minified ESM with code-splitting for intentional lazy chunks.
 * With `write: false` the files are returned in memory (used by the tests).
 */
export function bundle({
  write = true,
  outfile = join(ROOT, "dist/spycraft2.mjs"),
  outdir = dirname(outfile),
  minify = true
} = {}) {
  if (write) rmSync(join(outdir, "chunks"), { recursive: true, force: true });
  const entryName = basename(outfile, ".mjs");
  return build({
    entryPoints: { [entryName]: join(ROOT, "spycraft2.mjs") },
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    minify,
    legalComments: "none",
    banner: {
      js: "/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. https://mozilla.org/MPL/2.0/ */"
    },
    sourcemap: true,
    sourceRoot: "",
    outdir,
    entryNames: "[name]",
    chunkNames: "chunks/[name]-[hash]",
    outExtension: { ".js": ".mjs" },
    plugins: [makePrecompiledTemplatesPlugin(), inlineNonLazyDynamicImports],
    write,
    logLevel: "silent"
  });
}

/**
 * Concatenate and minify every stylesheet listed in system.json in manifest order.
 * Relative `url("../assets/...")` paths stay valid when shipped at `styles/spycraft2.bundle.css`.
 */
export async function bundleCss({
  write = true,
  outfile = join(ROOT, "dist/styles/spycraft2.bundle.css"),
  minify = true
} = {}) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "system.json"), "utf8"));
  const combined = (manifest.styles ?? [])
    .map(rel => {
      if (!/^styles\/[^/]+\.css$/.test(rel))
        throw new Error(`bundleCss expects direct styles/*.css paths to keep relative url() valid: ${rel}`);
      const css = readFileSync(join(ROOT, rel), "utf8");
      if (/@import\b/i.test(css))
        throw new Error(`Unexpected @import directive in ${rel}; list stylesheets in system.json instead.`);
      return css;
    })
    .join("\n");
  const { code, warnings } = await transform(combined, { loader: "css", minify, legalComments: "none" });
  const cssBanner =
    "/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. https://mozilla.org/MPL/2.0/ */\n";
  const output = cssBanner + code;
  if (write) {
    mkdirSync(dirname(outfile), { recursive: true });
    writeFileSync(outfile, output, "utf8");
  }
  return { code: output, warnings, outfile };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [jsResult, cssResult] = await Promise.all([bundle(), bundleCss()]);
  for (const warning of [...jsResult.warnings, ...cssResult.warnings]) console.warn(warning.text);
  console.log("dist/spycraft2.mjs, chunks, and dist/styles/spycraft2.bundle.css written.");
}
