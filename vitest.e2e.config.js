// @ts-check
import { defineConfig } from "vitest/config";

/**
 * Pruebas de extremo a extremo en un navegador real (Playwright + Chromium)
 * contra Hosting, Auth y Realtime Database emulados.
 * Ejecutar con `npm run test:e2e`. Nunca se conectan a producción.
 */
export default defineConfig({
  test: {
    include: ["tests/e2e/**/*.test.js"],
    environment: "node",
    testTimeout: 45000,
    hookTimeout: 45000,
    fileParallelism: false,
  },
});
