import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: { alias: [{ find: /^@\//, replacement: root }, { find: "server-only", replacement: `${root}node_modules/server-only/empty.js` }] },
  test: { include: ["tests/**/*.test.ts"], environment: "node", restoreMocks: true, unstubGlobals: true, unstubEnvs: true },
});
