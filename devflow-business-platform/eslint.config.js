import tseslint from "typescript-eslint";
export default tseslint.config(
  { ignores: ["**/dist/**", "node_modules/**"] },
  ...tseslint.configs.recommended,
  { rules: { "@typescript-eslint/no-explicit-any": "error" } },
  {
    files: ["src/workflow/**/*.ts", "src/workspace/**/*.ts", "src/common.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            "@nestjs/*",
            "@prisma/*",
            "typeorm",
            "amqplib",
            "pg",
            "**/database/**",
            "**/api/**",
            "**/workers/**",
          ],
        },
      ],
    },
  },
);
