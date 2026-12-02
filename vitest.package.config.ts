import { defineConfig } from "vitest/config";

// The npm package installed with npx: the first run downloads the dependencies.
export default defineConfig({ test: { include: ["test/package/**/*.pkg.ts"], testTimeout: 180_000, hookTimeout: 60_000 } });
