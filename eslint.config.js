// @ts-check
import js from "@eslint/js";
import globals from "globals";

export default [
  {
    // public/vendor: SDK de terceros, verificado contra el paquete con `npm run check:vendor`.
    ignores: ["node_modules/**", "functions/node_modules/**", "coverage/**", ".firebase/**", "public/js/shared/**", "functions/shared/**", "public/vendor/**"],
  },
  js.configs.recommended,
  {
    // Núcleo compartido: debe ser puro y funcionar en navegador y Node.
    files: ["shared/**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { structuredClone: "readonly" } },
    rules: {
      "no-restricted-globals": ["error", "window", "document", "localStorage", "fetch"],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "El núcleo debe ser determinista: inyecte el RNG." },
        { object: "Date", property: "now", message: "El núcleo debe ser puro: reciba `now` como parámetro." },
      ],
    },
  },
  {
    // Código del cliente (módulos que se agregarán desde la entrega 1B).
    files: ["public/js/**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: globals.browser },
  },
  {
    // Cloud Functions (servidor, Node 22).
    files: ["functions/**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: globals.node },
  },
  {
    // Scripts, pruebas y configuración: Node.
    files: ["scripts/**/*.mjs", "tests/**/*.js", "*.config.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: globals.node },
  },
  {
    // Pruebas en navegador: el código de page.evaluate corre en Chromium.
    files: ["tests/e2e/**/*.js", "tests/demo/**/*.js", "tests/multijugador/**/*.js"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
