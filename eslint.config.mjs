import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // react-three-fiber scenes mutate three.js objects (uniforms, cameras,
    // vectors) inside useFrame and read refs in the render loop. That is the
    // documented R3F pattern for 60fps work without React re-renders, and it
    // is what these React-Compiler-oriented rules forbid. Scoped to 3D code
    // only; the rest of the app keeps the rules.
    files: ["components/three/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/immutability": "off",
      "react-hooks/refs": "off",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
