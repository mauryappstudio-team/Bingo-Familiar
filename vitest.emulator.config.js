// @ts-check
import { defineConfig } from "vitest/config";

/**
 * Pruebas contra Firebase Emulator Suite.
 * Se ejecutan con `npm run test:emulators`, que levanta los emuladores,
 * corre estas pruebas y los apaga. Nunca se conectan a producción.
 */
export default defineConfig({
  test: {
    include: ["tests/emulator/**/*.test.js", "tests/rules/**/*.test.js"],
    environment: "node",
    testTimeout: 20000,
    fileParallelism: false,
  },
});
