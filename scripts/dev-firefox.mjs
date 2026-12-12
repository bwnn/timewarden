#!/usr/bin/env node
// Development runner: builds once, then keeps `vite build --watch` and
// `web-ext run` alive together so Firefox loads the extension and picks up
// every rebuild of `dist/firefox/`.
import { spawn } from 'node:child_process';

const children = new Set();
let shuttingDown = false;

function spawnPnpm(script, args) {
    return spawn('pnpm', ['exec', script, ...args], {
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
}

function waitForExit(child) {
    if (child.exitCode !== null || child.signalCode !== null) {
        return Promise.resolve(child.exitCode);
    }
    return new Promise((resolve) => child.once('exit', (code) => resolve(code)));
}

function shutdown(message) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (message) console.error(`[dev:firefox] ${message}`);

    for (const child of children) {
        child.kill('SIGTERM');
    }

    // Do not hang forever if a child ignores SIGTERM.
    const forceKill = setTimeout(() => {
        for (const child of children) {
            child.kill('SIGKILL');
        }
    }, 3000);
    forceKill.unref();
}

function runLongLived(script, args) {
    const child = spawnPnpm(script, args);
    children.add(child);
    child.on('exit', (code, signal) => {
        children.delete(child);
        if (!shuttingDown) {
            process.exitCode = code ?? 1;
            shutdown(`${script} ${args.join(' ')} exited (${signal ?? `code ${code}`})`);
        }
    });
    return child;
}

async function main() {
    // `web-ext run` needs the extension directory to exist, so make sure the
    // very first build ran before anything watches or loads it.
    const initialBuild = spawnPnpm('vite', ['build', '--mode', 'firefox']);
    const buildCode = await waitForExit(initialBuild);
    if (buildCode !== 0) {
        console.error('[dev:firefox] initial "vite build" failed; not starting Firefox.');
        process.exitCode = buildCode ?? 1;
        return;
    }

    runLongLived('vite', ['build', '--mode', 'firefox', '--watch']);
    runLongLived('web-ext', ['run', '--source-dir', 'dist/firefox']);
}

process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

main().catch((error) => {
    console.error(error);
    shutdown();
    process.exitCode = 1;
});
