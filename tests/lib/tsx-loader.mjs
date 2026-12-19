// Resolver + loader hook used by settings-render.mjs.
//
// Node cannot load `.tsx`, and this repo's components use `@/lib/...` aliases and
// extensionless relative imports. Both are handled here so the *real* component source
// is rendered, compiled by the esbuild that already ships with the project.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { createRequire } from "node:module";

const ROOT = process.env.KORA_ROOT || process.cwd();
const require = createRequire(`${ROOT}/package.json`);
const esbuild = require("esbuild");

const hasExt = (spec) => /\.[mc]?[jt]sx?$/.test(spec);

export async function resolve(specifier, context, next) {
  let spec = specifier;
  if (spec.startsWith("@/")) {
    const base = `${ROOT}/src/${spec.slice(2)}`;
    if (existsSync(base)) spec = pathToFileURL(base).href;
    else
      for (const ext of [".tsx", ".ts", ".js"]) {
        if (existsSync(base + ext)) spec = pathToFileURL(base + ext).href;
      }
  }
  // Bare `next/server` is how 130 route files in this repo import it, and Next's
  // own build resolves it. Node's ESM resolver, reached through this hook, does
  // not: it wants the extension. The rewrite is here rather than in the source so
  // the source stays idiomatic Next and the loader stays the only place that
  // knows it is standing in for a bundler.
  if (spec === "next/server") spec = "next/server.js";
  if ((spec.startsWith("./") || spec.startsWith("../")) && context.parentURL?.startsWith("file:") && !hasExt(spec)) {
    const base = dirname(fileURLToPath(context.parentURL));
    for (const ext of [".tsx", ".ts", ".js", "/index.tsx", "/index.ts"]) {
      const candidate = resolvePath(base, spec + ext);
      if (existsSync(candidate)) return next(pathToFileURL(candidate).href, context);
    }
  }
  return next(spec, context);
}

export async function load(url, context, next) {
  if (/\.tsx?$/.test(url)) {
    const source = readFileSync(fileURLToPath(url), "utf8");
    const js = await esbuild.transform(source, {
      loader: url.endsWith(".tsx") ? "tsx" : "ts",
      format: "esm",
      target: "node20",
      jsx: "automatic",
      sourcemap: false,
    });
    return { format: "module", source: js.code, shortCircuit: true };
  }
  return next(url, context);
}
