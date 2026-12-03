import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{packages,services,apps}/*/{src,lib,test}/**/*.test.ts"],
    passWithNoTests: true,
    // Database tests share the machine with builds and live servers.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
