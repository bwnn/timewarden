# Development

Requires [pnpm](https://pnpm.io/) and the Node.js version in
[.node-version](../.node-version).

## Build and run

```bash
pnpm install
pnpm build
```

The build writes the extension to `dist/firefox/` and copies it to
`dist/chrome/`, changing only `manifest.json`. For a watch build with a
temporary Firefox profile and the extension loaded, run `pnpm dev:firefox`.

To load a build by hand in Firefox, open `about:debugging#/runtime/this-firefox`,
choose **Load Temporary Add-on...** and select `dist/firefox/manifest.json`.

For Chrome, run `pnpm dev` to keep watching, open `chrome://extensions`, turn on
Developer mode and choose **Load unpacked** with `dist/chrome`. Click the reload
icon on the extension card after each rebuild.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Build in watch mode |
| `pnpm dev:firefox` | Build, watch and run the extension in Firefox |
| `pnpm build` | Production build to `dist/firefox/` and `dist/chrome/` |
| `pnpm test` | Run the unit tests once (`pnpm test:watch` watches) |
| `pnpm check` | Run Biome, type checking, Svelte checks and the tests |
| `pnpm fix` | Apply Biome lint and format fixes |
| `pnpm lint` | Lint and format-check with Biome |
| `pnpm lint:ext` | Validate the built extension with `web-ext lint` |
| `pnpm bundle` | Build unsigned `.zip` files for Firefox and Chrome |
| `pnpm release` | Prepare a release PR (see [Releasing](#releasing)) |

`pnpm check` is the local gate and never modifies files; tests live next to the
code as `src/**/*.test.ts`.

## Source layout

| Directory | Contents |
|---|---|
| `src/core` | Pure logic and storage access |
| `src/background` | Tracking and blocking |
| `src/ui` | Components and state shared by the pages |
| `src/popup` | The toolbar popup |
| `src/settings` | The settings page and rule editor |
| `src/dashboard` | The history dashboard and charts |
| `src/blocked` | The blocked page |
| `src/test` | Fake browser API and test factories |

## Browser differences

The code is shared and must not branch on the browser; only the manifests in
`manifest/` differ. Chrome's `key` fixes the extension ID, and so the stored
data, if the folder moves. It is a public key, not a secret. Chrome 148 is the
first version with the `browser` namespace and Promise replies from
`runtime.onMessage`.

## Releasing

```bash
pnpm release minor   # or patch, major
```

Run it on an up-to-date `main`. It bumps the version in `package.json`, pushes a
`release/vX.Y.Z` branch and prints a link that opens the PR, with the changes
since the last release filled in. Merging the PR publishes it; closing the PR
cancels it.

Add `--pr` to open the PR from the terminal instead, which needs the
[GitHub CLI](https://cli.github.com/).

The rule behind it: on every push to `main`, the
[release workflow](../.github/workflows/release.yml) checks whether the version
in `package.json` has a tag. If not, it builds the extension, signs it with
Mozilla, and creates the tag and GitHub release. The build copies the version
into the extension's manifest, so `package.json` is the only place it is set.

Each release includes the signed `timewarden-firefox-X.Y.Z.xpi` and an
`updates.json`, which installed Firefox copies check to update themselves. It
also includes `timewarden-chrome.zip`, which is unsigned and does not update
itself.

### If a release fails

Use **Re-run failed jobs** on the workflow run. Mozilla signs each version only
once, so if signing says the version already exists, change `package.json` to the
next patch version in a PR and merge that instead.

### Signing keys

`AMO_JWT_ISSUER` and `AMO_JWT_SECRET` come from the
[Mozilla API keys page](https://addons.mozilla.org/developers/addon/api/key/).
Store them as secrets of a GitHub environment named `release` that only allows
deployments from `main`, not as repository secrets.
