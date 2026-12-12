import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const __dirname = import.meta.dirname;

function readJson(file: string) {
    return JSON.parse(readFileSync(resolve(__dirname, file), 'utf8'));
}

// One build per browser: `vite build --mode firefox` writes dist/firefox and
// `vite build --mode chrome` writes dist/chrome. The code is the same in both.
export default defineConfig(({ mode: browser }) => {
    const dist = resolve(__dirname, 'dist', browser);

    return {
        plugins: [
            tailwindcss(),
            svelte(),
            // After the build: flatten HTML entrypoints, copy icons, write the manifest
            {
                name: 'extension-build',
                // Checked here, not on load: svelte-check loads this file too
                buildStart() {
                    if (browser !== 'firefox' && browser !== 'chrome') {
                        throw new Error('Choose a browser: --mode firefox or --mode chrome');
                    }
                },
                writeBundle() {
                    const entrypointsDir = resolve(dist, 'src', 'entrypoints');

                    // Move HTML files from src/entrypoints/ to the root of the build
                    if (existsSync(entrypointsDir)) {
                        for (const file of readdirSync(entrypointsDir)) {
                            if (file.endsWith('.html')) {
                                renameSync(resolve(entrypointsDir, file), resolve(dist, file));
                            }
                        }
                        // Clean up empty nested dirs
                        rmSync(resolve(dist, 'src'), { recursive: true, force: true });
                    }

                    // Copy static/icons
                    const iconsSource = resolve(__dirname, 'static', 'icons');
                    const iconsDest = resolve(dist, 'icons');
                    if (existsSync(iconsSource)) {
                        mkdirSync(iconsDest, { recursive: true });
                        for (const file of readdirSync(iconsSource)) {
                            copyFileSync(resolve(iconsSource, file), resolve(iconsDest, file));
                        }
                    }

                    // The only difference between browsers. The version comes from
                    // package.json, its only source.
                    const manifest = {
                        ...readJson('manifest/shared.json'),
                        ...readJson(`manifest/${browser}.json`),
                        version: readJson('package.json').version,
                    };
                    writeFileSync(
                        resolve(dist, 'manifest.json'),
                        `${JSON.stringify(manifest, null, 4)}\n`,
                    );
                },
            },
        ],
        resolve: {
            alias: {
                $core: resolve(__dirname, 'src/core'),
            },
        },
        build: {
            outDir: dist,
            emptyOutDir: true,
            target: 'es2022',
            minify: false, // Easier debugging for extension review
            rolldownOptions: {
                input: {
                    popup: resolve(__dirname, 'src/entrypoints/popup.html'),
                    settings: resolve(__dirname, 'src/entrypoints/settings.html'),
                    dashboard: resolve(__dirname, 'src/entrypoints/dashboard.html'),
                    blocked: resolve(__dirname, 'src/entrypoints/blocked.html'),
                    background: resolve(__dirname, 'src/background/index.ts'),
                },
                output: {
                    entryFileNames: (chunkInfo) => {
                        // Background script needs to be at background/index.js
                        if (chunkInfo.name === 'background') {
                            return 'background/index.js';
                        }
                        return 'assets/[name]-[hash].js';
                    },
                    chunkFileNames: 'assets/[name]-[hash].js',
                    assetFileNames: 'assets/[name]-[hash][extname]',
                },
            },
        },
    };
});
