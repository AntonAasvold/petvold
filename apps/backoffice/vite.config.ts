import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Vaadin's usage statistics (used by @vaadin/component-base) replaced with a no-op: see src/vendor/no-usage-statistics.ts. */
export const NO_USAGE_STATISTICS = {
  find: /^@vaadin\/vaadin-usage-statistics(\/vaadin-usage-statistics(-collect)?\.js)?$/,
  replacement: fileURLToPath(new URL('./src/vendor/no-usage-statistics.ts', import.meta.url)),
};

/** The back office (ADR 0035): static files, talking to the API at VITE_API_URL. */
export default defineConfig({
  // 5180, not Vite's usual 5173, which other local apps often hold.
  server: { port: 5180, strictPort: true },
  resolve: { alias: [NO_USAGE_STATISTICS] },
  build: { target: 'es2022', sourcemap: true },
});
