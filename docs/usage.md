# Usage

Add rules in the settings page. Each rule has one or more site patterns that
share a daily limit and, optionally, a weekly limit. Only the active tab and
tabs playing audio count toward a limit.

![Settings page listing the configured rules](screenshots/settings.png)

## Site patterns

| Pattern | Matches |
|---|---|
| `example.com` | `example.com` and `www.example.com` |
| `www.example.com` | only `www.example.com` |
| `*.example.com` | `example.com` and every subdomain |
| `example.com/shorts` | `/shorts` and anything under `/shorts/` |

When rules overlap, time counts toward every matching rule, and a page is
blocked if any of them is blocked. For example, blocking `youtube.com` also
blocks `youtube.com/shorts`, but not the other way around.

## Limits

- Daily limits reset at one time of day, midnight by default. Weekly limits
  reset on a chosen weekday, Monday by default.
- Changing a limit on a rule you have already used today takes effect at the
  next reset.
- When time runs out, a short grace period (one minute by default) lets you
  wrap up before the site is blocked. It happens at most once per rule per day.

## Blocked hours

A rule can block its sites during set hours, such as weekdays 09:00-17:00,
however much time is left. There is no grace period.

## Focus mode

Focus mode, started from the popup, blocks every enabled rule for 15 to 240
minutes. Ending it early means waiting through a 15-second countdown.

## Exempt this page

For legitimate use of a limited site, the popup can exempt the current page
after a short countdown. The time comes out of a shared daily allowance (15
minutes by default) instead of the site's limits.

The exemption covers one tab on one exact URL and ends when you navigate away.
It is not available once a site is blocked or in its grace period.

## Data and backup

Usage history is stored only in your browser. Each visit records the full URL,
when it happened and the rules it entered. The last 34 finished days are kept,
plus today.

Settings can export your rules and settings to a JSON file, with or without the
history. Importing a backup replaces your current rules and settings. If you
choose to include the history, it also replaces all stored usage, including
today's.
