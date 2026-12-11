# TimeWarden

Enforce daily time limits on websites. Take control of your browsing habits.

**This project was entirely generated and developed by AI** (Claude Code, using `claude-opus-4-5` and later models). Every commit authored by AI is prefixed with `(Claude Code)` in the subject line and ends with a footer naming the model that generated it. The full development history -- from initial scaffold through all feature iterations -- was driven by AI with human direction. You can view the complete implementation plans and development journals in the `.ai/` directory (git-ignored, available only in local clones).

---

## What Is TimeWarden?

TimeWarden is a Manifest V3 Firefox extension (Firefox 140+) that works like iOS Screen Time for your browser. You configure per-rule daily time limits and the extension tracks your active browsing time, warns you as limits approach, and blocks access when time runs out.

**Core principles:**

- **No quick way around a limit** -- limit changes take effect at the next reset, disabling or deleting a rule with activity today means typing its name, and an exemption can never reopen a blocked site. Restoring a backup *with usage history* replaces today's usage too; that is the one deliberate way to reset it.
- **Site rules** -- exact hosts, `www` variants, wildcard subdomains and path prefixes; `youtube.com` does not match `music.youtube.com` unless a rule says so
- **Multi-tab awareness** -- several tabs of the same rule do not drain time faster
- **Active engagement only** -- only focused tabs (and audible background media) count toward limits
- **Zero runtime dependencies** -- everything compiles away at build time

## Features

- **Per-rule daily time limits** with second-level precision
- **Optional weekly limits** for a rule, reset on a configurable weekday
- **One budget per rule** -- every pattern of a rule shares its daily and weekly budget
- **Site rules** -- several patterns can share one rule: limit a whole site, a `www` host only, every subdomain, or a URL path prefix (see below)
- **Blocked hours** -- per-rule scheduled blocks (for example weekdays 09:00-17:00) that apply regardless of remaining time
- **Focus mode** -- block every enabled rule for 15-240 minutes with one click
- **One global reset time** -- the daily and weekly counters reset at the time you choose
- **Exempt this page** -- exempt the current tab after a short countdown, charged to a global daily allowance
- **Grace period** -- a final warning window before hard-blocking a rule
- **Blocking page** -- one "Time's Up" layout for daily limits, weekly limits, blocked hours and focus, with today's used time, visits, blocked attempts and sessions
- **Notifications** -- a master switch, default daily/weekly thresholds and per-rule overrides, using percentages or time left; two identical thresholds in one list are rejected
- **Toolbar badge** -- live remaining time, block state, focus countdown or exemption countdown
- **Destructive action confirmation** -- disabling or deleting a rule with activity today requires typing its name
- **Revert changes** -- undo unsaved edits in settings with a single click
- **Backup and restore** -- export rules and settings with or without usage history, import after a validated preview
- **Dashboard** -- history for the last 7, 14 or 30 days: total and per-day averages, days within budget, a stacked daily chart with a table view, a sortable per-rule table with rule ids and expandable per-site and blocked-by-reason breakdowns, an hour-of-day heatmap and exempt time
- **Dark mode** -- light, dark, or system-preference with class-based toggling
- **Keyboard accessibility** -- focus-visible styles, ARIA roles, reduced-motion support

### Site rules

A tracked site is a rule pattern, not just a hostname. Patterns are lowercase
and may take four forms:

| Pattern | Matches |
|---|---|
| `example.com` | `example.com` and `www.example.com` |
| `www.example.com` | only `www.example.com` |
| `*.example.com` | `example.com` and every subdomain at any depth |
| `example.com/shorts` | the host as above, but only when the path is `/shorts` or starts with `/shorts/` |

Path matching is on segment boundaries, so `/shortsfoo` does not match
`example.com/shorts`. Multi-segment prefixes such as `/r/funny` are allowed, and
the host and path forms combine (`*.example.com/path`). Ports, queries,
fragments, other wildcards and IPv6 are not supported. IPv4 hosts and
`localhost` are allowed as plain hosts.

Two semantics rules apply:

1. **Tracking** -- time on a URL counts toward EVERY enabled rule whose
   patterns match it, and a navigation that enters several rules logs them all
   in one visit. With a
   `youtube.com` rule (one hour) and a
   `youtube.com/shorts` rule (15 minutes), a minute on Shorts uses a minute of
   both budgets, while a minute on `/watch` uses only the first. Each rule
   records the most specific of its own matching patterns as the session's
   site. Specificity -- longer path prefixes first, then an exact host (or its
   `www` variant) over a wildcard, then the longer host, then lexical order as
   a deterministic tie-break -- only picks that recorded pattern and orders the
   rules. A single-page site can move between patterns without a reload (for
   example `youtube.com` to `youtube.com/shorts` via `pushState`), which closes
   one stretch and starts the next at the same instant.
2. **Blocking** -- a URL is blocked if ANY matching enabled rule is blocked.
   When the `youtube.com` rule is blocked, `youtube.com/shorts` is blocked too;
   when only `youtube.com/shorts` is blocked, `youtube.com/watch` stays
   allowed. Grace periods work the same way: a URL in its own rule's grace
   period is still blocked if another matching rule is blocked.

### Settings

The settings tab edits one draft of the whole configuration and validates it
before writing it; the background picks the new config up from storage. It has
four sections:

- **General** -- the daily reset time (one time for every rule), the weekday
  weeks start on, the grace period, the exemption allowance and countdown, and
  the theme (system, light or dark).
- **Default notifications** -- the master switch and the default daily and
  weekly threshold lists. Weekly thresholds only apply to rules with a weekly
  limit.
- **Rules** -- add, edit, disable or delete rules. The rule editor covers the
  name, patterns, daily limit, optional weekly limit, blocked hours and
  per-rule notification thresholds ("use defaults" or a custom list).
- **Backup** -- export a JSON file with or without usage history, and import a
  backup after a validated preview.

Disabling or deleting a rule that has activity today asks you to type the
rule's name first. The Save button writes the whole config, and validation
errors appear next to the field that caused them.

### Blocked hours

Each rule can have up to ten recurring blocked-hours windows. A window selects
one or more weekdays and a start and end time in local time, for example
"weekdays 09:00-17:00". While a window is active the site is blocked no matter
how much daily time is left, and browsing inside it is not tracked, so it never
eats into the daily limit.

A window whose end is earlier than its start crosses midnight: it starts on the
listed day and ends on the following day. Overlapping and back-to-back windows
become one continuous block. Windows follow the local clock across daylight
saving changes.

Unlike a reached daily limit, entering a blocked window is immediate -- there is
no grace period. When the window ends the site becomes available again (subject
to its daily limit), and the blocked page switches to "Available again" with a
link back to where you were.

### Focus mode

The popup's Focus section blocks every enabled rule at once. Pick 25 or 50
minutes, or enter any custom duration from 15 to 240 minutes.

While focus mode is active:

- Every enabled rule is blocked, even one with time left on its daily limit,
  and browsing is not tracked, so focus time never eats into a limit.
- The toolbar badge shows the remaining whole minutes on a purple background.
- The blocked page says focus mode is on, shows the end time, and switches to
  "Available again" with a link back once focus ends.

Starting a second session while one is running extends it and never shortens
it; "Extend +25m" adds 25 minutes on top of the current end time. A daily
limit or a blocked-hours window still takes precedence on the blocked page,
since those blocks persist after focus ends.

Ending early takes friction: press **End early** and wait through the
15-second countdown. **Cancel** aborts it, and closing the popup aborts it too.
The session survives event-page restarts, and **importing a backup does not
cancel an active focus session**.

### Exempt this page

The popup can exempt the current page. Only one
exemption exists at a time. It is offered only when at least one rule matches
the tab's URL and none of those rules is blocked or in grace, and it starts
after a configurable countdown (10 seconds by default) during which time still
counts.

While an exemption is active, that exact tab and URL (ignoring the `#fragment`)
is exempt from every rule that matches it. Its counting time is charged to the
global daily exemption allowance (15 minutes by default, configurable up to two
hours). The exemption ends when the tab navigates, the tab closes, you press
**End**, the allowance runs out, any rule matching its URL becomes blocked or
enters grace, or the day resets.

### Weekly limits

A rule can carry an optional weekly limit in addition to its daily one. The
weekly window resets at the start of the configured **week start day**
(Monday by default, Sunday optional) at the global reset time. Weekly limits
are enforced exactly like daily limits: the site is blocked when either budget
runs out. If the remaining weekly allowance is smaller than the daily limit,
today's budget is capped by it and the popup says so.

Limit changes take effect at the next reset. The first time a rule records
activity on a day it snapshots the limits in force for that day, so editing a
limit never changes the day in progress.

### Visit log

Every navigation that enters a rule the previous URL did not match is logged on
that day as one visit: the full URL navigated to (query and fragment included),
the timestamp, and the ids of the rules it entered, most specific first. Moving
within a rule (`/watch?v=1` to `/watch?v=2`) logs nothing, and one navigation
logs at most one visit. A blocked navigation still logs the visit, marked with
the blocking rule and reason, so it counts as a blocked attempt rather than a
successful visit; returning from the blocked page to the site logs a fresh
visit. The URLs are stored locally with the rest of the usage history and are
included in backups that export history.

### Dashboard

The dashboard is the history view; live detail for the page you are on stays in
the popup. It reads the same storage as every other page and includes today's
in-flight time. A range selector switches between the last 7, 14 and 30 days.
Every number is derived from the stored session ranges, visits and per-rule day
entries: daily and per-site time, hour-of-day totals, session counts, longest
sessions, visits and blocked attempts.

- **Summary** -- total tracked time, the average per day (over every day in the
  range, including days without activity), days within budget ("6 of 7 days":
  every rule stayed under the daily limit it snapshotted that day, allowing one
  second of rounding, and no visit that day was blocked by a daily or weekly
  limit) and the number of budget blocks (daily or weekly limit blocked
  attempts) in the range.
- **Daily chart** -- one stacked bar per day, one segment per rule. The four
  rules with the most time in the range get the first four chart colours and
  everything else is summed as "Other". Round gridline steps give the Y axis,
  X labels thin out for 30 days and a legend names each colour. Every
  bar is keyboard focusable with a spoken summary and shows the same breakdown
  in a tooltip on hover and focus. **Show as table** renders the same numbers as
  an HTML table.
- **Rules table** -- one row per configured rule, plus deleted rules that still
  have history ("Deleted rule" with the old id). Columns cover the range total,
  average per day, sessions, longest session, successful visits, blocked
  attempts and a meter for today's use against today's budget while the rule is
  enabled. The **id**
  column shows the first eight characters of the rule id, keeps the full id in a
  tooltip and copies it to the clipboard: rule ids key every session and
  per-rule day entry in storage, the backup file and the blocked-page URL, so
  this is the debugging handle. Expand a row for the per-site totals and their
  share of the rule's time, plus a one-line breakdown of blocked attempts by
  reason ("Blocked: 3 daily limit · 1 blocked hours") when there are any; click
  **Total** or **Name** to sort.
- **Time of day** -- a 24-column heatmap of the range, summed over all rules or
  filtered to one rule, with a toggle between tracked time and session starts.
  Every column has a screen-reader label.
- **Exempt time** -- the time charged to the exemption allowance in the range
  and today.

The dashboard shows an empty state when no rules exist or the range has no
activity.

### Backup

A backup is compact JSON with the shape
`{ exportedAt, rules, settings, history? }`. There is no format or version
marker: import validates the whole file and rejects anything that does not
match. Exporting can include usage history; `history` holds the finished days
and today, oldest first, including each day's visits (with their full URLs).
Importing shows a preview first (rule count, day count
and export date) and, on confirmation, replaces the config and, with "replace
usage history" ticked, the stored days: the backup's day for today becomes
`today`, earlier days become `history`, and anything outside the kept range is
dropped. **Data from the previous version of TimeWarden is not migrated or
imported.**

### Block priority and grace

When several reasons apply at once, the blocked page shows the strongest one:

1. `dailyLimit` -- the rule's daily budget (until the next daily reset)
2. `weeklyLimit` -- its weekly budget (until the next week start)
3. `blockedHours` -- a blocked-hours window (until the window ends)
4. `focus` -- an active focus session (until it ends)

The page shows when the block lifts and a countdown to it: a ticking clock
under a day ("2:05:09"), days and hours beyond that ("2d 22h").

A grace period only shields the budget reasons, `dailyLimit` and `weeklyLimit`.
Blocked hours and focus mode are never delayed by grace. Grace starts at most once per
rule per day, while the rule is being tracked, and never runs past the next
daily reset.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Language | TypeScript (strict mode) |
| UI Framework | Svelte 5 (runes) |
| Styling | Tailwind CSS v4 |
| Build Tool | Vite 8 |
| Extension API | MV3 (`browser.*` namespace) |
| Runtime Dependencies | None |

## Prerequisites

- **Node.js** >= 22 (the exact version is pinned in `.node-version`, currently 26)
- **pnpm** (any recent version; developed on v10)

## Getting Started

```bash
# Clone the repository
git clone git@github.com:bwnn/timewarden.git
cd timewarden

# Install dependencies
pnpm install

# Build for production
pnpm run build

# Or watch for changes during development
pnpm run dev
```

The built extension is output to the `dist/` directory.

### Loading in Firefox

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on...**
3. Select any file inside the `dist/` directory (e.g. `dist/manifest.json`)

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm run dev` | Build in watch mode for development |
| `pnpm run dev:firefox` | Build, watch, and run the extension in Firefox (`web-ext run`) |
| `pnpm run build` | Production build to `dist/` |
| `pnpm test` | Run the unit tests once with Vitest |
| `pnpm run check` | Read-only gate: Biome check, typecheck, Svelte checks and tests |
| `pnpm run fix` | Apply Biome lint and format fixes (`biome check --write`) |
| `pnpm run lint` | Lint and format-check the repository with Biome |
| `pnpm run lint:ext` | Validate the built extension with `web-ext lint` |
| `pnpm run bundle:firefox` | Build and package into an unsigned `.zip` for Firefox |
| `pnpm run typecheck` | Run TypeScript type checking |
| `pnpm run svelte-check` | Run Svelte-specific validation |

## Development

`pnpm test` runs the Vitest unit tests once (`pnpm run test:watch` watches). The tests live next to the code as `src/**/*.test.ts`: core logic, the background engine driven through `src/test/fake-browser.ts` with an injected clock, and the plain view-model helpers next to each page. Svelte components themselves are exercised through `svelte-check` and the build.

`pnpm dev:firefox` runs one `vite build`, then `vite build --watch` and `web-ext run --source-dir dist` side by side, so a temporary Firefox profile opens with the extension loaded and picks up every rebuild. Ctrl+C stops both.

`pnpm check` is the local gate and never modifies files: `biome check && tsc --noEmit && svelte-check && vitest run`. Use `pnpm fix` (`biome check --write`) to apply the Biome fixes it reports.

Biome lints and formats `.svelte` files with its full Svelte support and the default accessibility rules on every file; there are no per-file overrides.

CI runs on every push to `main` and on every pull request (`.github/workflows/ci.yml`): lint, typecheck, `svelte-check`, tests, build, and `web-ext lint`. Node comes from `.node-version` (currently 26), so use the same version locally.

## Project Structure

```
timewarden/
├── manifest.json              # MV3 browser extension manifest
├── package.json
├── vite.config.ts             # Multi-entry build config with post-build plugin
├── tsconfig.json
├── svelte.config.js
├── static/icons/              # Extension icons (SVG source + PNGs)
└── src/
    ├── app.css                # Tailwind v4 entry, colour tokens, dark mode, a11y
    ├── browser.d.ts           # WebExtension API type declarations
    ├── core/                  # pure logic + typed storage access
    │   ├── model.ts           # All persisted and runtime types
    │   ├── defaults.ts        # Defaults, limits, new rule/threshold
    │   ├── periods.ts         # Day/week math in local time (DST-safe)
    │   ├── rules.ts           # Site rule patterns and every matching rule
    │   ├── schedule.ts        # Blocked-hours windows
    │   ├── focus.ts           # Focus session helpers and constants
    │   ├── evaluate.ts        # evaluate(): every rule's status
    │   ├── sessions.ts        # Stretch helpers: seconds, runs, hour split
    │   ├── notify.ts          # Thresholds and notification text
    │   ├── validate.ts        # Config/rule/settings validation
    │   ├── format.ts          # Duration, time and date formatting
    │   ├── backup.ts          # Backup JSON build/parse
    │   ├── storage.ts         # Typed storage access + change subscription
    │   └── messages.ts        # The UI → background command union
    ├── background/            # MV3 event page
    │   ├── index.ts           # Listener registration only
    │   ├── engine.ts          # Serialized command queue + reconcile loop
    │   ├── tracker.ts         # Tabs/windows/idle model
    │   ├── days.ts            # In-memory today + history, dirty-only writes
    │   ├── badge.ts           # Toolbar badge state
    │   └── effects.ts         # Redirect/notify/badge/alarm wrappers
    ├── ui/                    # Shared UI layer
    │   ├── store.svelte.ts    # Reactive storage read + evaluate()
    │   ├── store-data.ts      # Day merge and evaluation wiring
    │   ├── page.ts            # mountPage(): CSS, mount, theme
    │   ├── messages.ts        # Typed command senders
    │   ├── block.ts           # Block-reason copy and time labels
    │   └── components/        # Button, Card, Dialog, Field, Toggle,
    │                          # DurationInput, TimeInput, Status, Meter,
    │                          # PatternListEditor, ThresholdListEditor, ScheduleEditor
    ├── entrypoints/           # HTML entry points for each UI page
    ├── popup/                 # Toolbar popup
    ├── settings/              # Settings page + rule draft/summary helpers
    │   ├── draft.ts           # Rule editor draft, summaries, field-error lookup
    │   └── components/        # General, notifications, rules, backup sections
    ├── dashboard/             # History dashboard: charts, rule table, hours
    │   ├── aggregate.ts       # Pure range aggregation for every panel
    │   └── components/        # Summary tiles, daily chart, rule table,
    │                          # hour-of-day heatmap, exemption tile
    ├── blocked/               # One blocked-page layout
    └── test/                  # fake browser + test factories
```

## Architecture

The background is an MV3 event page. `background/index.ts` registers every
listener once and forwards events to `engine.ts`, which owns one serialized
command queue and a single in-memory state. After every command it reconciles
tracking, grace, blocked tabs, notifications, exemption, badge and the next
alarm.
The background is the only writer of `runtime`, `today` and `history`; the
settings page is the only UI writer of `config`. See
[ARCHITECTURE.md](ARCHITECTURE.md) for the full design.

Storage has four keys: `config` (the rules and settings), `runtime` (open
stretches, grace, focus and the exemption), `today` (the day in progress) and
`history` (up to 34 finished days, oldest first). `today` changes on every visit
and session end while `history` changes only at rollover or import, so a visit
never rewrites or rebroadcasts the whole history.

UI pages read `config`, `runtime`, `today` and `history` straight from storage
through the shared `src/ui/store.svelte.ts`, run `evaluate()` themselves and
re-render on storage changes. They never poll the background for data. The only
messages they send are the commands in `src/core/messages.ts`: exemption, focus
and backup import. A page that shows countdowns ticks its own clock once a
second while visible.

## Releases

Signed Firefox `.xpi` files are available on the [GitHub Releases](https://github.com/bwnn/timewarden/releases) page. These can be installed directly in Firefox without any developer settings.

### Setup (one-time)

The release workflow signs the extension via the [AMO API](https://addons-server.readthedocs.io/en/latest/topics/api/signing.html), which requires API credentials:

1. Log in to [addons.mozilla.org](https://addons.mozilla.org/)
2. Go to **Tools > Manage API Keys** (or visit https://addons.mozilla.org/developers/addon/api/key/)
3. Generate credentials -- you'll get a **JWT issuer** and **JWT secret**
4. Add them as repository secrets in GitHub (**Settings > Secrets and variables > Actions**):
   - `AMO_JWT_ISSUER` -- the JWT issuer (API key)
   - `AMO_JWT_SECRET` -- the JWT secret

### Creating a release

1. Bump the version in **both** `manifest.json` and `package.json` (they must match).
2. Commit the version bump.
3. Tag the commit and push the tag:

```bash
git tag v1.0.0
git push origin v1.0.0
```

The GitHub Actions workflow runs the same lint, typecheck, Svelte check, test, build and `web-ext lint` steps as CI, then signs the extension via AMO as an unlisted extension and attaches the signed `.xpi` to a new release.

### Local bundling (unsigned)

For development and testing via `about:debugging`:

```bash
pnpm run bundle:firefox
# Output: web-ext-artifacts/timewarden-<version>.zip
```

## Known Limitations

- **No migration** -- the storage layout and backup format were rebuilt. Data
  written by the previous version of TimeWarden is not carried over, and
  backups in the old format are rejected
- **Not published** -- the extension is not on any extension store; install via GitHub Releases or load from source

## License

This project does not currently include a license.
