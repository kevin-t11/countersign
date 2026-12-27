import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // beUI's source, copied in by its installer. Fix problems there, not here.
    "src/components/motion/**",
    "src/lib/hooks/**",
    "src/lib/sounds/**",
    "src/lib/{audio-context,ease,focusable,layers,scroll-lock,touch}.ts",
    "src/lib/{i18n,presence-gate,sound}.tsx",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
