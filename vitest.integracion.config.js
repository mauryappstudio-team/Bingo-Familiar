// @ts-check
import { defineConfig } from "vitest/config";

/** Funciones con Admin SDK real contra el emulador de Database (sin producción). */
export default defineConfig({
  test: { include: ["tests/integracion/**/*.test.js"], environment: "node", testTimeout: 60000, fileParallelism: false },
});
