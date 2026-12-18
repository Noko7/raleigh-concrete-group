import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // A leading underscore marks a parameter or binding kept on purpose
      // (a signature callers rely on, or a key dropped by rest destructuring).
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      // Swapping <a> for <Link> turns full page loads into client-side
      // navigations, which is a behaviour change. Surface it, don't fail on it.
      "@next/next/no-html-link-for-pages": "warn",
    },
  },
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "supabase/**",
      "public/**",
      ".claude/**",
      "next-env.d.ts",
    ],
  },
]);

export default eslintConfig;
