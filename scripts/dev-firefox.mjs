#!/usr/bin/env node
// Rebuilds dist/firefox on every change and runs it in a temporary Firefox
// profile, which reloads the extension after each build.
import { spawn } from 'node:child_process';
import { build } from 'vite';

let firefox = null;

function startFirefox() {
    firefox = spawn('pnpm', ['exec', 'web-ext', 'run', '--source-dir', 'dist/firefox'], {
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    firefox.on('exit', (code) => process.exit(code ?? 1));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        if (firefox) firefox.kill('SIGTERM');
        else process.exit();
    });
}

// Each build empties dist/firefox first, so wait for the first one to finish.
const watcher = await build({ mode: 'firefox', build: { watch: {} } });
watcher.on('event', ({ code }) => {
    if (code === 'BUNDLE_END' && !firefox) startFirefox();
});
