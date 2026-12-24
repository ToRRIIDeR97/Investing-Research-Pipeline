import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "next-env.d.ts",
      "storage/**",
      "prototype/**",
      "python/**",
      "services/**",
      "Implementations/**",
      "Research References/**",
      "handover files/**",
      "docs/**",
      "drizzle/**",
      ".claude/**",
    ],
  },
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
  {
    files: ["**/*.cjs", "tests/**"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
];

export default config;
