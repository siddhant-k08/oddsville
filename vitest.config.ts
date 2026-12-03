import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{packages,services,apps}/*/{src,lib,test}/**/*.test.ts"],
    passWithNoTests: true,
  },
});
