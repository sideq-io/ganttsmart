import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: [{ find: '@', replacement: path.resolve(import.meta.dirname, './src') }],
  },
  test: {
    pool: 'vmThreads',
    environment: 'node',
    include: ['server/test/**/*.test.ts', 'src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
