import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: { include: ["src/**"], exclude: ["src/main.ts"], thresholds: { lines: 85, branches: 75 } },
  },
});
