import tseslint from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "src/shared/api/generated/**",
      "playwright-report/**",
      "test-results/**",
      "reports/**",
      "blob-report/**",
      "e2e-secrets/**",
      "playwright/.auth/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    plugins: { "react-hooks": hooks },
    rules: { ...hooks.configs.recommended.rules },
  },
);
