import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@reel/protocol": r("./packages/protocol/src/index.ts"),
      "@reel/engine": r("./packages/engine/src/index.ts"),
      "@reel/ingest": r("./packages/ingest/src/index.ts"),
      "@reel/render-web": r("./packages/render-web/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "tests/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
