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
src/test/       fake-browser.ts and test factories
```

Every module in `src/core` is pure except `storage.ts`, which owns all
`browser.storage` access. No core module imports from `src/lib`,
`src/background` or any UI code.

The legacy `src/lib/`, `src/background/` and page code is still in place and
still runs. It is replaced by the background and UI described at the end of
this document in the next PR of this stack.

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

## Background and UI (next PR of this stack)

The background will own a single serialized command queue over an in-memory
`{ config, runtime, days }`, drive tracking from tab, window and idle events,
reconcile after each command (rollover, tracking transitions, grace, blocks,
notifications, exemption, badge, tick alarm), and persist only changed keys.
The UI will read storage directly through a shared Svelte store, render
`evaluate()` and send only commands (exempt, focus, backup import). These
sections land in the next PR of this stack; the core modules above are their
shared contract.

## Tests

Core tests sit next to the code (`*.test.ts`) and cover periods including DST,
matching/specificity, schedules, focus helpers, evaluate scenarios, notify,
validate, backup round-trips, formatting and storage against
`src/test/fake-browser.ts`. `pnpm bench` runs `evaluate.bench.ts` with 1000
rules × 3 patterns, 30 days of data and 20 tracked rules.
