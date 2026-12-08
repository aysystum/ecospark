import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // The seeded Monte-Carlo suites (20k-50k rounds) legitimately take seconds;
    // with every file running in parallel on a busy machine the 5 s default
    // reports timeouts as failures.
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "."),
      // Server-only modules are unit-tested directly; the marker throws outside RSC.
      "server-only": path.resolve(import.meta.dirname, "tests/__stubs__/server-only.ts"),
    },
  },
});
