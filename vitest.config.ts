import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": resolve(__dirname) },
  },
  test: {
    environment: "node",
    pool: "threads",
    setupFiles: ["./tests/setup.ts"],
    // next build copies sources into .next/standalone; never run those stale copies.
    exclude: [...configDefaults.exclude, ".next/**"],
  },
});
