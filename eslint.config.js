import tseslint from "typescript-eslint";
export default [
  { ignores: ["dist/**", "node_modules/**"] },
  { files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser } },
  {
    files: ["**/*.{js,ts,tsx}"],
    rules: { "no-debugger": "error", "no-constant-condition": "error" },
  },
];
