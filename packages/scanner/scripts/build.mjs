// Bundles the worker and CLI into dist/ (shared package included). Native or
// large runtime packages stay external and are installed in the container.
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts", "src/cli.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  external: ["playwright", "playwright-core", "axe-core", "@supabase/supabase-js"],
  banner: {
    js: "import { createRequire as __bugradarCreateRequire } from 'node:module'; const require = __bugradarCreateRequire(import.meta.url);",
  },
  logLevel: "info",
});
