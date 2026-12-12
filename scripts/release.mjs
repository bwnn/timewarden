#!/usr/bin/env node
// Opens a release PR: bumps the version in package.json on a release/vX.Y.Z
// branch. Merging that PR is what publishes (see .github/workflows/release.yml).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const PACKAGE = new URL('../package.json', import.meta.url);

/** Run a command and return its output; a failure throws with stderr shown. */
function run(command, ...args) {
    return execFileSync(command, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
}

function fail(message) {
    console.error(`[release] ${message}`);
    process.exit(1);
}

function bump(version, level) {
    const [major, minor, patch] = version.split('.').map(Number);
    if (level === 'major') return `${major + 1}.0.0`;
    if (level === 'minor') return `${major}.${minor + 1}.0`;
    return `${major}.${minor}.${patch + 1}`;
}

const level = process.argv[2];
if (!['patch', 'minor', 'major'].includes(level)) {
    fail('usage: pnpm release <patch|minor|major>');
}

// Check everything up front, so a failure leaves nothing half done.
run('gh', 'auth', 'status');
if (run('git', 'branch', '--show-current') !== 'main') fail('switch to main first.');
if (run('git', 'status', '--porcelain')) fail('commit or stash your changes first.');
run('git', 'fetch', '--quiet', '--tags', 'origin', 'main');
if (run('git', 'rev-parse', 'HEAD') !== run('git', 'rev-parse', 'origin/main')) {
    fail('main does not match origin/main; pull first.');
}

const pkg = JSON.parse(readFileSync(PACKAGE, 'utf8'));
const current = `v${pkg.version}`;
if (!run('git', 'tag', '--list', current)) {
    fail(`${current} is not released yet; check the Release workflow before starting another.`);
}
const changes = run('git', 'log', '--reverse', '--format=- %s', `${current}..HEAD`);
if (!changes) fail(`nothing has changed since ${current}.`);

pkg.version = bump(pkg.version, level);
const next = `v${pkg.version}`;
const branch = `release/${next}`;

run('git', 'switch', '--quiet', '--create', branch);
writeFileSync(PACKAGE, `${JSON.stringify(pkg, null, 4)}\n`);
run('git', 'commit', '--quiet', '--message', `Release ${next}`, 'package.json');
run('git', 'push', '--quiet', '--set-upstream', 'origin', branch);

const body = `Merging this PR signs and publishes ${next}. Close it to cancel.

## Changes since ${current}

${changes}`;
const url = run(
    'gh',
    ...['pr', 'create', '--base', 'main', '--head', branch],
    ...['--title', `Release ${next}`, '--body', body],
);
run('git', 'switch', '--quiet', 'main');
console.log(`[release] ${next}: ${url}`);
