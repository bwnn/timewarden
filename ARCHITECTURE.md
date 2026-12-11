# Architecture

TimeWarden is a Firefox MV3 extension that enforces daily and weekly time
limits on websites with hard blocks. There is one user and no migration path:
the design below is the target state, not a compatibility layer.

## Module map

```
src/core/       pure logic + typed storage access, shared by background and UI
  model.ts      all persisted and runtime types
  defaults.ts   default config/settings, new rule/threshold, limits
  periods.ts    day and week math in local time
  rules.ts      pattern parse/normalize/match + rule lookup
  schedule.ts   blocked-hours windows
  focus.ts      focus session helpers and constants
  evaluate.ts   evaluate(): every rule's status + next change time
  notify.ts     thresholds, due notifications, message text
  validate.ts   validateRule / validateSettings / validateConfig
  format.ts     duration/date formatting
  backup.ts     backup v2 build/parse
  storage.ts    typed browser.storage.local access + change subscription
  messages.ts   UI → background command union + shape check (no browser calls)
src/background/ the engine that runs the extension
  index.ts      listener registration only; forwards every event to the engine
  engine.ts     serialized command queue, reconcile loop, commands
  tracker.ts    in-memory tabs/windows/idle model and the counting-tab query
  days.ts       in-memory week of Day entries + dirty-only writes + pruning
  badge.ts      what the toolbar badge shows right now
  effects.ts    thin wrappers for redirect/notify/badge/alarm side effects
src/test/       fake-browser.ts and test factories
src/ui/         shared UI layer used by every page
  store.svelte.ts  reactive read of config/runtime/days + evaluate()
  store-data.ts    day merge and evaluation wiring (pure, tested)
  page.ts          CSS, mount and theme
  messages.ts      typed senders for the command union
  block.ts         block-reason copy and time labels
  components/      Button, Card, Dialog, Field, Toggle, DurationInput,
                   TimeInput, Status, Meter, PatternListEditor,
                   ThresholdListEditor, ScheduleEditor
src/popup, src/settings, src/blocked, src/dashboard  pages on top of src/ui
```

Every module in `src/core` is pure except `storage.ts`, which owns all
`browser.storage` access. No core module imports from `src/lib`,
`src/background` or any UI code. `src/background` depends only on `src/core`
and the WebExtension APIs. The UI depends only on `src/core` and its own
`src/ui` layer.

`src/lib/` has been deleted. Every page is a thin Svelte view over `src/ui`;
page-specific pure view models (popup rows and exemption states, block copy,
dashboard aggregation, settings rule drafts and field-error lookup) sit next to
their page as plain `.ts` modules. Nothing imports `$lib`.

## Data model

`Config` is `{ rules, settings }`; `Runtime` holds live tracking, grace,
focus and the active exemption. `Day` is one period keyed by the local
calendar date it started on. Each `RuleDay` stores counted seconds, per-pattern
seconds, visits, the day's limit snapshot, fired notification keys and session
statistics.

A `Rule` owns one or more patterns that share its budget. Patterns use the
same syntax and specificity as before:

- `example.com` — the host and its `www.` variant;
- `www.example.com` — exactly that host;
- `*.example.com` — the apex and every subdomain;
- `example.com/path` — path prefix on segment boundaries.

## Storage keys and writers

| key | value | single writer |
| --- | --- | --- |
| `config` | `Config` | UI pages (backup import goes through a background command) |
| `runtime` | `Runtime` | background |
| `day:YYYY-MM-DD` | `Day` | background |

At most 35 `day:` keys are kept; older ones are pruned on rollover. The
background also writes `config` and `day:*` during a backup import because it
must stop tracking first. Everything else follows the table.

`storage.ts` exposes `loadConfig`/`saveConfig`, `loadRuntime`/`saveRuntime`,
`loadDays`/`saveDays`/`removeDays`, `dayKey`, `emptyDay`, `emptyRuleDay` and
`onStorageChange`, which turns local changes into a typed
`{ config?, runtime?, days? }` callback.

The engine also writes one `storage.session` key, `engineSession`. Firefox
clears `storage.session` when the browser exits but keeps it across event-page
unloads, so its presence tells a resumed page apart from a browser restart.

## Day and week periods

One global reset time (`settings.resetTime`, `HH:MM`, default `00:00`) starts
every day. A day is named by the local date it started on: before the reset
time the current day is still the previous date. Weeks start on
`settings.weekStartDay` (0 = Sunday, default 1 = Monday) at the reset time.

Dates are built with `new Date(y, m, d, hh, mm)` and never by adding 24 hours of
milliseconds, so DST days keep the wall-clock reset time. `periods.ts` provides
`dayFor`, `dayStartMs`, `nextResetMs`, `addDays`, `weekdayOf`,
`weekStartDate`, `weekDates` and `nextWeekResetMs`.

## Evaluation

`evaluate({ config, days, runtime, now })` builds shared totals once — today's
`Day`, this week's earlier days and their per-rule sums, plus fired notification
keys — then evaluates each enabled rule. Cost is O(rules + days); there is no
per-rule storage scan.

Per rule:

```
weeklyLeftAtDayStart = snapshot.weekly - earlierWeekSeconds
todayBudget          = min(snapshot.daily, weeklyLeftAtDayStart)
cappedByWeekly       = weeklyLeftAtDayStart < snapshot.daily
remainingToday       = max(0, todayBudget - usedToday)   // includes in-flight
```

Limits are snapshotted into the `RuleDay` the first time a rule records activity
on a day. Later config edits do not change that day's snapshot; before any
activity the current config values apply. In-flight seconds are
`(now - tracking.startedAt) / 1000`, clamped at zero.

A URL is blocked when any enabled rule with a matching pattern is blocked.
Reasons, highest priority first: `limit`, `weekly`, `schedule`, `focus`.
`isUrlBlocked` walks matching rules from most specific to least specific and
returns the first blocked one, so a blocked broader rule still blocks a URL
whose own rule is not blocked.

Grace shields only the budget reasons. It applies when the budget is exhausted,
`runtime.grace[ruleId].date === today` and `now < endsAt`; schedule and focus
still block during grace. It is per rule per day and starts at most once.

Focus is a global session that blocks every enabled rule. Time is not counted
during focus.

`Evaluation.nextChangeAt` is the earliest future moment any output could change
without a new browser event: a tracked rule's budget exhaustion, its next
threshold crossing, grace ends, schedule boundaries, focus end, exemption start,
exemption allowance exhaustion and the next reset. Past candidates are ignored.

## Notifications

Settings contain a master switch and two default threshold lists, `daily` and
`weekly`; a rule may override either (an empty list means none). A threshold is
`percentUsed` (1–99) or `timeLeft` seconds (60–86400).

`notify.ts` computes the enabled thresholds for a rule, the notifications due
now (`dueNotifications`) and the next future threshold crossing
(`nextThresholdAt`). Daily keys are `daily:<id>` and weekly keys `weekly:<id>`;
they are stored on `RuleDay.notified` and make each threshold fire at most once
per day or week. Only tracked, unblocked rules are notified. Daily and weekly
thresholds that fire together produce one combined message. Weekly thresholds
are ignored for rules without a weekly limit. `graceMessage` supplies the
"time's up — blocking in N s" text.

## Exemption

One exemption may exist at a time. It belongs to a tab and an exact URL
(ignoring the fragment), starts after a countdown, and while active the tab
does not count toward any rule: its counting time is charged to the global
daily allowance (`Day.exemptSeconds`). It ends on navigation, tab close, manual
end, exhausted allowance, a block on its rule or the day reset. `evaluate`
reports the exemption and the remaining allowance, including in-flight exempt
time.

## Validation, backup, formatting

Validation is hand-written (`validate.ts`): no schema library, no silent
clamping. It normalizes and dedupes patterns, checks cross-rule pattern and id
uniqueness, and validates settings ranges and thresholds.

A backup is `{ format: 'timewarden-backup', version: 2, exportedAt, config,
days? }`. `backup.ts` builds and parses it; parsing re-validates the whole file
and rejects other formats or versions with a readable error. `format.ts` is the
only place durations, badges, clock times and dashboard dates are rendered.

## Background

The background is an event page: Firefox may unload it between events and load
it again for the next one. `index.ts` therefore registers every listener
synchronously at module top level and does nothing else; each listener forwards
to the engine and logs a failed promise. Listeners: `tabs.onActivated`,
`tabs.onUpdated`, `tabs.onRemoved`, `windows.onFocusChanged`,
`idle.onStateChanged` (with `idle.setDetectionInterval(60)`),
`alarms.onAlarm`, `runtime.onMessage`, `storage.onChanged` (config key only),
`runtime.onStartup`, `runtime.onInstalled` and `notifications.onClicked`.

### One queue, one writer

`engine.ts` owns the in-memory `{ config, runtime, days }`. Initialization is
memoized and every entry point awaits it, so the first event of a page load
loads config/runtime, recovers tabs and the focused window, reads the idle
state and reconciles before anything else runs.

Initialization calls `dropStaleSessions` before that first reconcile. Persisted
tracking survives an event-page unload, but it must not credit time from before
a browser restart or across a machine sleep. The `storage.session` marker tells
the two apart: when it is missing this is a new browser session, so every
persisted session ends at its last flush; when it is present the gap is only
credited up to `MAX_RESUME_GAP_MS` (5 minutes), because the 30-second flush
alarm wakes the page well within that and a longer gap means the machine slept.
Nothing past the last flush is counted.

Every event becomes a command appended to a single promise-chain queue.
Commands never await the queue from inside, so there is no re-entrancy and no
interleaving between an event's read and its write. The background is the sole
writer of `runtime` and `day:*`; it also writes `config` during a backup import,
which is a command because tracking must stop first. That is what makes the
"single writer per key" table below safe without locks.

After each command the engine runs `reconcile(now)`:

1. **Rollover.** If `dayFor(now)` changed, flush tracking into the old day at
   the period boundary (and end its sessions), clear that day's grace and
   exemption, persist, load the new week, restart sessions on the new day, and
   prune `day:*` keys beyond the newest 35. A page that was resumed after the
   reset starts its new session at `now` instead of charging the unknown gap.
2. **Desired tracking.** For every counting tab (active tab of the focused
   window while not idle, or audible), `ruleForUrl` picks the most specific
   enabled rule. Rules that are blocked or in grace are skipped; the active
   exempt tab counts toward the exemption instead. Focused wins over audible.
3. **Apply the delta.** Stop sessions that are no longer wanted, flushing
   seconds, `bySite` and `secondsByHour` and updating `longestSessionSeconds`;
   start new ones (creating the `RuleDay` snapshot, `sessions++`,
   `sessionsByHour++`). A pattern change re-attributes elapsed time without
   starting a new session.
4. **Grace, blocks, notifications, exemption.** Budget exhaustion while
   tracked starts grace (at most once per rule per day; `graceSeconds = 0`
   blocks immediately) and stops tracking; newly blocked rules count a block
   and their open tabs are redirected; due threshold notifications are sent
   and their keys recorded; the exemption charges its tab's counting time to
   `Day.exemptSeconds` and ends on navigation, tab close, manual end, a block
   on its rule, an exhausted allowance or the day reset. The pass repeats up
   to twice if any of this changed state, so an exemption ending can start
   tracking in the same reconcile.
5. **Persist.** Only changed keys are written: `runtime` when its state
   changed, `day:` entries only when their numbers changed.
6. **Badge and tick.** The badge follows the active tab's rule, a focus
   session, or the active exemption; a seconds-level countdown (grace,
   exemption, under a minute left) schedules a 1 s `setTimeout` refresh.
   A single `tick` alarm is armed at `Evaluation.nextChangeAt` (cleared when
   null), and a `flush` alarm every 0.5 min moves in-flight time into today's
   day (and re-anchors active sessions) so storage and the UI stay current and
   a restart never loses more than the last flush.

Navigation is handled directly on `tabs.onUpdated` with a `url`: the engine
evaluates in memory (no storage read), counts a visit when the tab moves into a
rule it was not in before, and redirects to
`blocked.html?rule=<id>&url=<encoded original>` when `isUrlBlocked` matches.
Non-http(s) URLs (including the blocked page itself) are never redirected.

### Commands

`src/core/messages.ts` defines the one discriminated union the UI sends:
`exempt.start {tabId}`, `exempt.end`, `focus.start {minutes}`, `focus.extend`,
`focus.end` and `backup.import {json, includeDays}`, each with a typed result
(`exempt.start` can refuse with `not-tracked-site`, `blocked`, `in-grace`,
`no-allowance` or `already-exempt`). The background validates every incoming
message shape and answers `{ ok: false, error }` for anything else. A backup
import is re-parsed and re-validated, flushes and stops all tracking, clears
runtime except an active focus session, replaces config (and all day keys when
asked), reloads state and reconciles.

### The UI

The UI never asks the background for data. Each page mounts a fresh
`AppStore` (`src/ui/store.svelte.ts`) that reads `config`, `runtime` and every
`day:*` key through `core/storage`, runs `evaluate()` itself and re-renders
when storage changes. Day changes are merged by date, so a background flush
never replaces the history the dashboard is showing. Pages that display
countdowns construct the store with `{ tick: true }`: `now` advances once a
second while `document.visibilityState === 'visible'` and stops while hidden.
There is no polling of the background. Only the first load (or a retry after
an error) shows the loading state; a refresh keeps the page mounted so local
state such as a "Backup restored" message survives.

Svelte `$state` values are proxies, which structured clone refuses. Pass
`$state.snapshot(value)` to anything that clones or stores (`structuredClone`,
`browser.storage`, the core draft and backup helpers); unit tests run on plain
objects and cannot catch a missing snapshot.

`src/ui/page.ts` is the only page bootstrap: every `main.ts` is
`mountPage(App)`. It imports `app.css`, mounts on `#app` and applies the theme
from `config.settings.theme` (`dark` class on `<html>`), following OS preference
changes while the setting is `system` and config changes written by the settings
page.

`src/ui/messages.ts` wraps `browser.runtime.sendMessage` with the discriminated
union from `core/messages`, so each command gets its result type. These are the
only writes the UI performs: `exempt.start`, `exempt.end`, `focus.start`,
`focus.extend`, `focus.end` and `backup.import` (settings).

`src/ui/components/` is the design system; views compose it rather than styling
raw elements. Tokens live in `src/app.css` with dark values under `.dark`:
`--bg` (page behind cards), `--surface`, `--surface-muted`, `--surface-hover`,
`--border`, `--border-strong`, `--text`, `--text-muted`, `--primary` (with
`-hover`, `-soft` and `--on-primary`), `--danger`, `--warning`, `--success`,
`--focus` (each with a `-soft` fill), `--chart-1…5`, `--bar-empty`, `--overlay`.
Views use them through Tailwind arbitrary values, never a literal colour. The
same file documents the type scale (12px minimum) and the two control heights,
32px (`sm`) and 36px (`md`), shared by buttons, inputs, selects and segmented
controls so a row of controls lines up; `.tw-control` is the one text-field
look.

- Controls: `Button` (primary, secondary, ghost, danger, danger-ghost; sm/md;
  leading icon, icon-only, link and full-width forms), `Input` (text or number
  with a unit suffix), `Select`, `TimeInput`, `DurationInput` (one row of hours
  and minutes, clamped), `SegmentedControl` (radio pill group), accessible
  `Toggle`, `Checkbox`.
- Layout: `PageHeader`, `Card` (icon, title, description, actions, anchor id,
  flush body for tables), `Field` (stacked label, hint, error; ids passed to
  the control through a snippet parameter), `SettingRow` (label left, control
  in a fixed-width right column).
- Display: `Icon` (the one stroke icon set), `Badge`, `Tag` (monospace pattern
  chip), `Stat`, `Meter`, `Alert`, `Status` (loading/error with retry/empty),
  native `Dialog` (focus moves in and returns, Escape cancels, optional
  type-to-confirm).
- Editors: `PatternListEditor`, `ThresholdListEditor`, `ScheduleEditor`.

Pages:

- Popup — the active tab's rule via `ruleForUrl`: remaining today and this
  week, why a day is capped by the weekly allowance, block reason and end time,
  grace countdown. "Exempt this page" starts the delayed exemption, shows the
  refusal reason as words, counts down while pending and shows the remaining
  allowance with End while active. Focus control starts 25/50/custom minutes,
  extends by 25 and ends only after the 15-second hold. A compact list shows
  every enabled rule with today's used/budget.
- Blocked page — one layout. `rule` and `url` come from the query string; the
  heading and explanation come from the single block-reason table in
  `src/ui/block.ts`. It shows the end time and countdown, today's used time,
  visits and sessions, and switches to "Available again" with a link back to
  the original URL when the block lifts while the page is open.
- Settings — one draft of the whole `Config`, saved with `saveConfig` after
  `validateConfig`; validation errors appear next to their field and a failed
  write stays visible. Sections run Rules, General, Default notifications,
  Backup, with a sticky section nav on wide screens and a sticky save bar
  aligned to the content column. General: reset time, week start, grace, exemption
  allowance and countdown, theme. Default notifications: master switch plus the
  daily and weekly threshold lists. Rules: one card per rule with today's
  usage, add/edit/disable/delete, and a rule editor for name, patterns, daily
  and optional weekly limit, blocked hours and per-rule notification overrides.
  Disabling or deleting a rule that has activity today requires typing its name
  in the dialog. Backup: export with optional history, import with a parsed
  preview and confirmation via the `backup.import` command.
- Dashboard — the history view for the selected 7, 14 or 30-day range, on one
  `AppStore({ tick: true })`. `src/dashboard/aggregate.ts` is pure and owns
  every number: range dates, per-day per-rule seconds (today's in-flight time is
  folded in once from the evaluation), the top-four + Other chart series, the
  summary (range total, average per day over every day in range, days within
  budget, budget blocks), rule rows including deleted rule ids with per-site
  totals, hour-of-day sums, axis ticks and X-label thinning.
  `src/dashboard/components/` renders the summary tiles, the hand-built SVG
  stacked bar chart (drawn at the measured container width so labels stay at
  their real size; focusable bars, hover and focus tooltip, table view), the
  sortable and expandable rule table (rule id with copy), the hour-of-day
  heatmap and the exemption tile. Live detail for the current page stays in the
  popup.

## Tests

Core tests sit next to the code (`*.test.ts`) and cover periods including DST,
matching/specificity, schedules, focus helpers, evaluate scenarios, notify,
validate, backup round-trips, formatting and storage against
`src/test/fake-browser.ts`. `src/background/*.test.ts` drives the engine with
the same fake browser and an injected clock: tracking transitions, audible and
idle counting, shared budgets, grace → block → redirect, schedules, focus,
exemption, notification firing once across a restart, rollover and pruning,
config changes and backup import. UI view models — the store's day merge and
evaluation wiring, block-reason copy, popup rows, dashboard aggregation and the
settings rule draft, schedule summaries and field-error lookup — are plain
`.ts` modules next to their pages and are unit-tested the same way.
`pnpm bench` runs `evaluate.bench.ts` with 1000 rules × 3 patterns, 30 days of
data and 20 tracked rules.
