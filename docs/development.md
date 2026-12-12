# Development

Requires [pnpm](https://pnpm.io/) and the Node.js version in
[.node-version](../.node-version).

## Build and run

```bash
pnpm install
pnpm build
```

The build writes the extension to `dist/`. For a watch build with a temporary
Firefox profile and the extension loaded, run `pnpm dev:firefox`.

To load a build by hand, open `about:debugging#/runtime/this-firefox`, choose
**Load Temporary Add-on...** and select `dist/manifest.json`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Build in watch mode |
| `pnpm dev:firefox` | Build, watch and run the extension in Firefox |
| `pnpm build` | Production build to `dist/` |
| `pnpm test` | Run the unit tests once (`pnpm test:watch` watches) |
| `pnpm check` | Run Biome, type checking, Svelte checks and the tests |
| `pnpm fix` | Apply Biome lint and format fixes |
| `pnpm lint` | Lint and format-check with Biome |
| `pnpm lint:ext` | Validate the built extension with `web-ext lint` |
| `pnpm bundle:firefox` | Build an unsigned `.zip` for Firefox |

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

Bump the version in both `manifest.json` and `package.json`, commit it, then
push a `v*` tag (`git tag v1.2.3 && git push origin v1.2.3`).

The release workflow checks and builds the extension, signs it with Mozilla and
attaches the `.xpi` to a new GitHub release. Signing needs the `AMO_JWT_ISSUER`
and `AMO_JWT_SECRET` repository secrets.
