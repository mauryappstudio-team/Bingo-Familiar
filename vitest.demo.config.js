// @ts-check
import { defineConfig } from "vitest/config";

/** Demo local en Chromium (Playwright), sin emuladores ni red externa. */
export default defineConfig({
  test: { include: ["tests/demo/**/*.test.js"], environment: "node", testTimeout: 120000, hookTimeout: 30000 },
});
