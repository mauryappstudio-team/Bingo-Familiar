// @ts-check
import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: ["node_modules/**", "coverage/**", ".firebase/**", "public/js/shared/**"],
  },
  js.configs.recommended,
  {
    // Núcleo compartido: debe ser puro y funcionar en navegador y Node.
    files: ["shared/**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: {} },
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
    // Scripts, pruebas y configuración: Node.
    files: ["scripts/**/*.mjs", "tests/**/*.js", "*.config.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: globals.node },
  },
];
