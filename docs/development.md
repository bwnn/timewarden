# Development

Requires [pnpm](https://pnpm.io/) and the Node.js version in
[.node-version](../.node-version).

## Build and run

```bash
pnpm install
pnpm build
```

This makes one build per browser, in `dist/firefox/` and `dist/chrome/`. Both
contain the same code; only `manifest.json` differs. It combines
`manifest/shared.json` with the browser's own file from `manifest/`.

While developing:

- **Firefox:** `pnpm dev:firefox` opens a temporary profile with the extension
  loaded and reloads it on every change. To load a build by hand, open
  `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on...**
  and select `dist/firefox/manifest.json`.
- **Chrome:** `pnpm dev:chrome` rebuilds on every change. Open
  `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and
  select `dist/chrome`. Click the extension's reload icon after a rebuild.

Do not change `key` in `manifest/chrome.json`. It fixes the extension's ID, and
Chrome stores the user's data under that ID.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev:firefox` | Build, watch and run the extension in Firefox |
| `pnpm dev:chrome` | Build and watch for Chrome |
| `pnpm build` | Build for both (`build:firefox` or `build:chrome` for one) |
| `pnpm test` | Run the unit tests once (`pnpm test:watch` watches) |
| `pnpm check` | Run Biome, type checking, Svelte checks and the tests |
| `pnpm fix` | Apply Biome lint and format fixes |
| `pnpm lint` | Lint and format-check with Biome |
| `pnpm lint:firefox` | Check the Firefox build with Mozilla's linter |
| `pnpm bundle:firefox` | Build an unsigned `.zip` for Firefox |
| `pnpm bundle:chrome` | Build the `.zip` for Chrome |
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
in `package.json` has a tag. If not, it builds the extension and prepares each
browser in its own job:

- **Firefox:** signed by Mozilla as `timewarden-firefox-X.Y.Z.xpi`, with an
  `updates.json` that installed copies check to update themselves.
- **Chrome:** zipped as `timewarden-chrome.zip`.

When both are ready, it creates the tag and GitHub release. The build copies the
version into the manifest, so `package.json` is the only place it is set.

### If a release fails

Use **Re-run failed jobs** on the workflow run. Mozilla signs each version only
once, so if signing says the version already exists, change `package.json` to the
next patch version in a PR and merge that instead.

### Signing keys

`AMO_JWT_ISSUER` and `AMO_JWT_SECRET` come from the
[Mozilla API keys page](https://addons.mozilla.org/developers/addon/api/key/).
Store them as secrets of a GitHub environment named `release` that only allows
deployments from `main`, not as repository secrets.
