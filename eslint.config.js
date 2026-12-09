// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

const UI_STRING_MESSAGE = "Put UI strings in src/strings/en.ts, not in a screen.";
const NOT_CONSOLE = ':not(CallExpression[callee.object.name="console"] > *)';
const WORD = "[A-Za-z]";
const PROSE = `${WORD}\\s+${WORD}`;

/** Checked by src/strings/lint.test.ts against examples of what each selector should and should not catch. */
const UI_STRING_SELECTORS = [
  `JSXText[value=/${WORD}/]`,
  `JSXExpressionContainer > Literal[value=/${WORD}/]`,
  `JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/${WORD}/]`,
  `JSXAttribute[name.name=/^(aria-label|aria-description|aria-placeholder|title|placeholder|alt)$/] Literal`,
  `Property[key.name=/^(label|title|text|word|message)$/] > Literal[value=/${WORD}/]`,
  `Literal[value=/${PROSE}/]${NOT_CONSOLE}`,
  `TemplateLiteral${NOT_CONSOLE} > TemplateElement[value.raw=/${PROSE}/]`,
].map((selector) => ({ selector, message: UI_STRING_MESSAGE }));

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "src-tauri/target/", "src-tauri/gen/", "src-tauri/binaries/", "coverage/"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  jsxA11y.flatConfigs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // UI strings live in src/strings/en.ts (spec: Style & Feel » Feel and comparables). The heuristic: text
    // in JSX, any string with words separated by a space, and single words where they reach the screen.
    files: ["src/screens/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    rules: { "no-restricted-syntax": ["error", ...UI_STRING_SELECTORS] },
  },
);
