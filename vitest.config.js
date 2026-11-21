// @ts-check
import { defineConfig } from "vitest/config";

/** Pruebas unitarias: puras, sin red ni emuladores. */
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.js"],
    environment: "node",
  },
});
