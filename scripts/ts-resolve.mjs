// Lets plain `node` run the app's TypeScript modules for build scripts:
// extensionless relative imports ("./catalogue") resolve to .ts files and
// the "@/…" alias resolves to the project root, as in tsconfig.json. Type-
// only "@/…" imports are erased by Node's type stripping before resolution.
//
//   node --import ./scripts/ts-resolve.mjs scripts/build-learn-seed.mts
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");

function tryFile(base) {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.mts`, path.join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, next) {
    let base = null;
    if (specifier.startsWith("@/")) base = path.join(root, specifier.slice(2));
    else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (base && !path.extname(base)) {
      const file = tryFile(base);
      if (file) return next(pathToFileURL(file).href, context);
    }
    return next(specifier, context);
  },
});
