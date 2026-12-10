import js from "@eslint/js";
import globals from "globals";

/**
 * ESLint flat config.
 *
 * Deliberately close to `recommended`. Nothing stylistic lives here: Prettier
 * owns formatting (prettier.config.mjs), so there is no overlap to arbitrate and
 * no need for eslint-config-prettier. The three rules added below say something
 * about intent rather than about layout. Kept in step with the sibling bot,
 * Scouterna/discord-scoutid-linked-role.
 */
export default [
  js.configs.recommended,
  {
    files: ["src/**/*.js", "test/**/*.js", "*.js", "*.mjs"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      // Everything here runs in node: process, console, fetch, setTimeout.
      // Without this, `no-undef` reports all of them.
      globals: { ...globals.node },
    },
    rules: {
      // Loose equality only against null, where `!= null` is the idiom for
      // "null or undefined".
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      "prefer-const": "error",
    },
  },
];
