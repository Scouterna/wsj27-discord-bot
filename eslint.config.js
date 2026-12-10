import js from "@eslint/js";
import pluginN from "eslint-plugin-n";
import noSecrets from "eslint-plugin-no-secrets";
import promise from "eslint-plugin-promise";
import * as regexp from "eslint-plugin-regexp";
import globals from "globals";

/**
 * ESLint flat config.
 *
 * Nothing stylistic lives here: Prettier owns formatting (prettier.config.mjs),
 * so there is no overlap to arbitrate and no need for eslint-config-prettier.
 * Every rule added on top of `recommended` says something about intent or about
 * a mistake this code can make, not about layout. Kept in step with the sibling
 * bot, Scouterna/discord-scoutid-linked-role.
 *
 * - promise: discord.js handlers are async, and a promise nobody awaits or
 *   catches is an interaction that fails without a word in the log.
 * - n: the code runs on one Node version, and this catches APIs it lacks and
 *   imports of packages that are not declared.
 * - regexp: the mute notice is parsed back with a regex, and a member-written
 *   reason sits inside the text it reads.
 * - no-secrets: the repository is public, and a token pasted into a test or a
 *   comment would be published with the next push.
 */
export default [
  js.configs.recommended,
  pluginN.configs["flat/recommended-module"],
  promise.configs["flat/recommended"],
  regexp.configs["flat/recommended"],
  {
    files: ["src/**/*.js", "test/**/*.js", "*.js", "*.mjs"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      // Everything here runs in node: process, console, fetch, setTimeout.
      // Without this, `no-undef` reports all of them.
      globals: { ...globals.node },
    },
    plugins: { "no-secrets": noSecrets },
    rules: {
      // Loose equality only against null, where `!= null` is the idiom for
      // "null or undefined".
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      "prefer-const": "error",
      // Metric names are long underscore-joined words, which read as
      // high-entropy strings to the scanner.
      "no-secrets/no-secrets": ["error", { ignoreContent: ["^wsj27_[a-z_]+$"] }],
      // The bot is the process: it exits on a missing token before it has
      // anything to clean up, and after the signal handlers have flushed the
      // log and closed the gateway session. There is no caller to throw to.
      "n/no-process-exit": "off",
    },
  },
  {
    // Tooling and tests never ship in the image, so importing a devDependency
    // is what they are supposed to do.
    files: ["*.config.js", "*.config.mjs", "test/**/*.js"],
    rules: {
      "n/no-unpublished-import": "off",
    },
  },
];
