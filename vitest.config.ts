import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: {
            $lib: resolve(import.meta.dirname, 'src/lib'),
            $core: resolve(import.meta.dirname, 'src/core'),
        },
    },
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
        setupFiles: ['./vitest.setup.ts'],
    },
    benchmark: {
        include: ['src/**/*.bench.ts'],
    },
});
