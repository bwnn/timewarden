#!/usr/bin/env node
// Prints the update manifest Firefox polls (`update_url` in
// manifest/firefox.json) for a signed .xpi:
// node scripts/updates-json.mjs <manifest.json> <signed.xpi>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const [manifestPath, xpiPath] = process.argv.slice(2);
const { version, browser_specific_settings } = JSON.parse(readFileSync(manifestPath, 'utf8'));
const { id, strict_min_version } = browser_specific_settings.gecko;
const hash = createHash('sha256').update(readFileSync(xpiPath)).digest('hex');
const releases = 'https://github.com/bwnn/timewarden/releases/download';

const update = {
    version,
    update_link: `${releases}/v${version}/${basename(xpiPath)}`,
    update_hash: `sha256:${hash}`,
    applications: { gecko: { strict_min_version } },
};
console.log(JSON.stringify({ addons: { [id]: { updates: [update] } } }, null, 4));
