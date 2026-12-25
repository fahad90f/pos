import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({ root: path.resolve(import.meta.dirname, '..'), test: { include: ['tests/unit/**/*.test.ts', 'tests/acceptance/**/*.test.ts'], globalSetup: 'tests/support/build.ts', testTimeout: 60_000, hookTimeout: 60_000, maxWorkers: 4, reporters: ['default', ['json', { outputFile: 'test-results/tests.json' }]] } });
