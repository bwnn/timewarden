# <img src="static/icons/icon.svg" width="32" height="32" alt=""> TimeWarden

A Firefox and Chrome extension that sets daily and weekly time limits on
websites and blocks them when time runs out. Like Screen Time, for your browser.

![Dashboard with summary tiles and a stacked daily chart](docs/screenshots/dashboard.png)

<p align="center">
  <img src="docs/screenshots/popup.png" width="300" alt="Popup showing time left on YouTube and the focus controls">
  <img src="docs/screenshots/blocked.png" width="458" alt="Blocked page saying time is up for Reddit today">
</p>

## Features

- Daily and weekly limits for sites, subdomains or paths
- Blocked hours and a focus mode
- A small daily allowance for exempting a single page
- Warnings before time runs out
- A dashboard with up to 30 days of history
- All data stays in your browser, with JSON backup and restore

## Install

### Firefox

Requires Firefox 140 or later. Download `timewarden-firefox-X.Y.Z.xpi` from the
[latest release](https://github.com/bwnn/timewarden/releases/latest) and open it
in Firefox, or [build it from source](docs/development.md). Installed copies
update themselves from later releases.

### Chrome

Requires Chrome 148 or later on Windows, macOS or Linux. It is not in the Chrome
Web Store, so it is loaded unpacked:

1. Download
   [timewarden-chrome.zip](https://github.com/bwnn/timewarden/releases/latest/download/timewarden-chrome.zip)
   and unzip it into a folder you will keep, not Downloads or a cloud-synced
   folder, because Chrome runs the extension from there.
2. Open `chrome://extensions` and turn on Developer mode, which must stay on.
3. Choose Load unpacked and pick the folder that contains `manifest.json`.

Unlike Firefox, the Chrome version does not update itself. To update, download
the new zip, replace the contents of the same folder, and click the reload icon
on `chrome://extensions`. Rules and history are kept, but removing the extension
deletes them. Check the [releases page](https://github.com/bwnn/timewarden/releases)
for new versions.

If warnings do not appear, allow notifications for Chrome in the Windows or
macOS settings.

## Documentation

- [Usage](docs/usage.md)
- [Development](docs/development.md)

---

Written by AI (Claude Code) under human direction.
