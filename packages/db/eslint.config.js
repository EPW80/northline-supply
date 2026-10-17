import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["drizzle/**", "node_modules/**", "dist/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Drizzle query builders legitimately return promises inside chains.
      "@typescript-eslint/no-misused-promises": "off",
    },
  },
);
