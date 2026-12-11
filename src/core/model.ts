/**
 * Every persisted and runtime type the extension shares.
 *
 * Storage keys (browser.storage.local):
 *   config   Config      written by the UI (and by a backup import)
 *   runtime  Runtime     written by the background, every flush (~30 s)
 *   today    Day         written by the background, only when something happens
 *   history  Day[]       finished days, oldest first, at most 34; written at rollover / import
 *
 * A backup is `Config` plus `exportedAt` and an optional `history` (today included).
 * There is one `Day` type everywhere: in storage, in memory, in the UI, in the backup file.
 *
 * The core is pure: these types are plain data, so they structured-clone
 * through `browser.storage` and `postMessage` without help.
 */

/** Day of week, 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * Hours when the rule is blocked no matter how much budget is left
 * ("HH:MM", half-open, `end <= start` runs past midnight).
 */
export interface BlockedHours {
    days: Weekday[];
    start: string;
    end: string;
}

export type ThresholdKind = 'percentUsed' | 'timeLeft';

/**
 * A notification threshold. No `id`: a threshold's identity is its kind and
 * value (unique within one list), so the fired key is e.g. "daily:percentUsed:80".
 */
export interface Threshold {
    enabled: boolean;
    kind: ThresholdKind;
    /** Percent 1–99, or seconds 60–86400. */
    value: number;
}

/** Per-rule overrides; `undefined` means "use the settings defaults". */
export interface RuleNotifications {
    daily?: Threshold[];
    weekly?: Threshold[];
}

export interface Rule {
    /** `crypto.randomUUID()`, shown on the dashboard. */
    id: string;
    /** 1–40 characters, display name. */
    name: string;
    /** 1–20 patterns sharing this rule's budget. */
    patterns: string[];
    enabled: boolean;
    dailyLimitSeconds: number;
    weeklyLimitSeconds: number | null;
    /** At most 10. */
    blockedHours: BlockedHours[];
    /** A list here replaces the settings default for that period; omit to inherit. */
    notifications: RuleNotifications;
}

export interface Settings {
    /** "HH:MM"; a day starts at this local time. */
    resetTime: string;
    weekStartDay: Weekday;
    /** 0–3600. */
    graceSeconds: number;
    exemption: { allowanceSeconds: number; delaySeconds: number };
    notifications: { enabled: boolean; daily: Threshold[]; weekly: Threshold[] };
    theme: 'light' | 'dark' | 'system';
}

export interface Config {
    rules: Rule[];
    settings: Settings;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

/**
 * One stretch of time on one site. A stretch ends when tracking stops, the
 * tab switches to another site of the rule, or the day resets. A "session" in
 * the stats is a run of stretches for the same rule where each starts where
 * the previous ended.
 */
export interface Session {
    ruleId: string;
    /** The pattern that matched (the most specific one). */
    site: string;
    /** ms timestamps; start < end. */
    start: number;
    end: number;
}

/**
 * One navigation into a rule. Only logged when the navigation entered at
 * least one rule; the URL is stored as navigated, query and fragment included.
 */
export interface Visit {
    /** ms timestamp of the navigation. */
    at: number;
    /** The full URL navigated to, query and fragment included. */
    url: string;
    /** Rules this navigation entered (matched now, not matched by the previous URL). */
    ruleIds: string[];
    /** Present when the navigation was redirected to the blocked page. */
    blocked?: { ruleId: string; reason: BlockReason };
}

/**
 * What a rule needs per day that sessions and visits can't give. Created the
 * first time the rule has any activity that day.
 */
export interface RuleDay {
    ruleId: string;
    /** Limits in force for the day; later edits apply from the next reset. */
    dailyLimitSeconds: number;
    weeklyLimitSeconds: number | null;
    /** "daily:percentUsed:80", "weekly:timeLeft:3600". */
    notified: string[];
}

export interface Day {
    /** "YYYY-MM-DD", the local date the day started on (at `resetTime`). */
    date: string;
    exemptSeconds: number;
    rules: RuleDay[];
    /** Closed stretches only; open ones live in `Runtime.open`. */
    sessions: Session[];
    /** Successful and blocked navigations into a rule, in order. */
    visits: Visit[];
}

// ---------------------------------------------------------------------------
// Runtime (background-only state, never exported)
// ---------------------------------------------------------------------------

export type TrackReason = 'focused' | 'audible';

/** A stretch in progress. On close it becomes a `Session` in `today`. */
export interface OpenSession {
    ruleId: string;
    site: string;
    reason: TrackReason;
    start: number;
    /** Last flush. After a crash or sleep the stretch is closed here. */
    lastSeen: number;
}

export interface Exemption {
    tabId: number;
    /** Exact URL without the fragment. Every rule matching it is exempt. */
    url: string;
    /** Counting begins once now >= startsAt. */
    startsAt: number;
    countingSince: number | null;
}

export interface Focus {
    startedAt: number;
    endsAt: number;
}

export interface Runtime {
    /** Was `tracking: Record<ruleId, Tracking>`. */
    open: OpenSession[];
    exemption: Exemption | null;
    /** Was `Record<ruleId, { date, endsAt }>`; endsAt is capped at the next reset, so no date. */
    grace: { ruleId: string; endsAt: number }[];
    focus: Focus | null;
}

/** Why an enabled rule currently blocks its sites. */
export type BlockReason = 'dailyLimit' | 'weeklyLimit' | 'blockedHours' | 'focus';

// ---------------------------------------------------------------------------
// Backup file
// ---------------------------------------------------------------------------

/** `format` and `version` removed: validation alone decides if a file is usable. */
export interface Backup extends Config {
    exportedAt: string;
    /** Oldest first, today last. Omitted when history is not exported. */
    history?: Day[];
}
