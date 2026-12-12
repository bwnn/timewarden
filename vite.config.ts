import {
    copyFileSync,
    cpSync,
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
const browsers = ['firefox', 'chrome'] as const;

function readJson(file: string) {
    return JSON.parse(readFileSync(resolve(__dirname, file), 'utf8'));
}

export default defineConfig({
    plugins: [
        tailwindcss(),
        svelte(),
        // Post-build: flatten HTML entrypoints, copy icons and write a manifest
        // for each browser. Chrome gets a copy of the finished Firefox build.
        {
            name: 'extension-post-build',
            writeBundle() {
                const dist = resolve(__dirname, 'dist');
                const firefox = resolve(dist, 'firefox');
                const entrypointsDir = resolve(firefox, 'src', 'entrypoints');

                // Move HTML files from dist/firefox/src/entrypoints/ to dist/firefox/
                if (existsSync(entrypointsDir)) {
                    for (const file of readdirSync(entrypointsDir)) {
                        if (file.endsWith('.html')) {
                            renameSync(resolve(entrypointsDir, file), resolve(firefox, file));
                        }
                    }
                    // Clean up empty nested dirs
                    rmSync(resolve(firefox, 'src'), { recursive: true, force: true });
                }

                // Copy static/icons
                const iconsSource = resolve(__dirname, 'static', 'icons');
                if (existsSync(iconsSource)) {
                    const iconsDest = resolve(firefox, 'icons');
                    mkdirSync(iconsDest, { recursive: true });
                    for (const file of readdirSync(iconsSource)) {
                        copyFileSync(resolve(iconsSource, file), resolve(iconsDest, file));
                    }
                }

                // Chrome runs the same files; only the manifest differs.
                const chrome = resolve(dist, 'chrome');
                rmSync(chrome, { recursive: true, force: true });
                cpSync(firefox, chrome, { recursive: true });

                const { version } = readJson('package.json');
                const shared = readJson('manifest/shared.json');
                for (const browser of browsers) {
                    const manifest = {
                        ...shared,
                        ...readJson(`manifest/${browser}.json`),
                        version,
                    };
                    writeFileSync(
                        resolve(dist, browser, 'manifest.json'),
                        `${JSON.stringify(manifest, null, 4)}\n`,
                    );
                }
            },
        },
    ],
    resolve: {
        alias: {
            $core: resolve(__dirname, 'src/core'),
        },
    },
    build: {
        outDir: 'dist/firefox',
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
});
