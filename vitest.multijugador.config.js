// @ts-check
import { defineConfig } from "vitest/config";

/**
 * E2E multijugador (10 rondas, varios navegadores) contra Auth, Database y
 * Functions en el emulador. Ejecutar con `npm run test:multijugador`.
 */
export default defineConfig({
  test: {
    include: ["tests/multijugador/**/*.test.js"],
    environment: "node",
    testTimeout: 900000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
