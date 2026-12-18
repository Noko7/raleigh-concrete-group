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
      // TEMPORARY: eslint-plugin-react-hooks v7 (via eslint-config-next 16) added
      // these as errors; ~21 files trip them. Kept as warnings so the upgrade
      // doesn't change behavior; migrate file by file, then remove these.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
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
