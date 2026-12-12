#!/usr/bin/env node
// Pushes a release/vX.Y.Z branch that bumps the version in package.json, then
// links to the page that opens its PR. With --pr it opens the PR itself, which
// needs the GitHub CLI. Merging that PR is what publishes (see
// .github/workflows/release.yml).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const REPOSITORY = 'https://github.com/bwnn/timewarden';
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

const [level, flag, ...rest] = process.argv.slice(2);
const validFlag = flag === undefined || flag === '--pr';
if (!['patch', 'minor', 'major'].includes(level) || !validFlag || rest.length > 0) {
    fail('usage: pnpm release <patch|minor|major> [--pr]');
}
const openPr = flag === '--pr';

// Check everything up front, so a failure leaves nothing half done.
if (openPr) {
    try {
        run('gh', 'auth', 'status');
    } catch {
        fail('--pr needs the GitHub CLI installed and signed in; leave it out to use the browser.');
    }
}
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

// GitHub fills in the PR title and description from a branch's only commit.
const title = `Release ${next}`;
const body = `Merging this PR signs and publishes ${next}. Close it to cancel.

Changes since ${current}:

${changes}`;

run('git', 'switch', '--quiet', '--create', branch);
writeFileSync(PACKAGE, `${JSON.stringify(pkg, null, 4)}\n`);
run('git', 'commit', '--quiet', '--message', title, '--message', body, 'package.json');
run('git', 'push', '--quiet', '--set-upstream', 'origin', branch);

if (openPr) {
    const target = ['--base', 'main', '--head', branch];
    console.log(run('gh', 'pr', 'create', ...target, '--title', title, '--body', body));
} else {
    console.log(`[release] Open the PR: ${REPOSITORY}/compare/main...${branch}?expand=1`);
}
run('git', 'switch', '--quiet', 'main');
