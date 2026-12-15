import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  resolve: {
    // Solid's browser build is required for rendering/effects in jsdom tests
    conditions: ["development", "browser"],
    alias: [
      // unit tests mock these modules, but Vitest still needs the bare
      // specifier to resolve while analysing the file under test
      {
        find: /^@revolt\/state$/,
        replacement: path("./components/state/index.tsx"),
      },
    ],
  },
  test: {
    include: ["**/*.test.ts"],
  },
});
