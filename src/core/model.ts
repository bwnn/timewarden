/**
 * Every persisted and runtime type the extension shares.
 *
 * The core is pure: these types are plain data, so they structured-clone
 * through `browser.storage` and `postMessage` without help.
 */

/** Day of week, 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A recurring blocked-hours window in local time ("HH:MM").
 *
 * Windows are half-open `[start, end)`. `end <= start` crosses midnight:
 * the window starts on a listed day and ends on the following day.
 * `start === end` is invalid.
 */
export interface BlockSchedule {
    id: string;
    days: Weekday[];
    start: string;
    end: string;
}

export type ThresholdKind = 'percentUsed' | 'timeLeft';

/** One notification threshold: a percentage used or a time left. */
export interface Threshold {
    id: string;
    enabled: boolean;
    kind: ThresholdKind;
    /** Percent 1–99 for `percentUsed`; seconds 60–86400 for `timeLeft`. */
    value: number;
}

/** Per-rule overrides; `undefined` means "use the settings defaults". */
export interface RuleNotifications {
    daily?: Threshold[];
    weekly?: Threshold[];
}

export interface Rule {
    /** `crypto.randomUUID()` */
    id: string;
    /** 1–40 characters, display name. */
    name: string;
    /** 1–20 normalized patterns; all share this rule's budget. */
    patterns: string[];
    enabled: boolean;
    /** 60–86400. */
    dailyLimitSeconds: number;
    /** `null` or 60–604800. */
    weeklyLimitSeconds: number | null;
    /** At most 10 windows. */
    schedules: BlockSchedule[];
    notifications: RuleNotifications;
    /** ISO 8601 timestamp. */
    createdAt: string;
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

/** One rule's counters for one day. */
export interface RuleDay {
    /** Counted seconds today (float while in flight is flushed). */
    seconds: number;
    /** pattern -> seconds. */
    bySite: Record<string, number>;
    visits: number;
    /** Limits as they were when the rule first recorded activity today. */
    limits: { dailySeconds: number; weeklySeconds: number | null };
    /** 'daily:<thresholdId>' | 'weekly:<thresholdId>'. */
    notified: string[];
    /** How many times a block started today. */
    blocks: number;
    /** ms timestamp, or null. */
    firstBlockedAt: number | null;
    /** Tracking sessions started. */
    sessions: number;
    longestSessionSeconds: number;
    /** Length 24, local hour of day. */
    secondsByHour: number[];
    /** Length 24, session starts. */
    sessionsByHour: number[];
}

export interface Day {
    /** "YYYY-MM-DD": the local date the period started on. */
    date: string;
    rules: Record<string, RuleDay>;
    exemptSeconds: number;
}

export type TrackReason = 'focused' | 'audible';

export interface Tracking {
    /** Last flush point (ms). */
    startedAt: number;
    /** When the current session began (ms). */
    sessionStartedAt: number;
    reason: TrackReason;
    /** The pattern the tab currently matches. */
    site: string;
}

export interface Exemption {
    tabId: number;
    url: string;
    ruleId: string;
    /** ms; counting begins once `now >= startsAt`. */
    startsAt: number;
    /** ms when it began counting toward the allowance, or null. */
    countingSince: number | null;
}

/** Grace belongs to one day so it cannot leak into the next. */
export interface Grace {
    date: string;
    endsAt: number;
}

export interface Focus {
    startedAt: number;
    endsAt: number;
}

export interface Runtime {
    /** ruleId -> live tracking (`startedAt` = last flush point). */
    tracking: Record<string, Tracking>;
    exemption: Exemption | null;
    /** ruleId -> grace. */
    grace: Record<string, Grace>;
    focus: Focus | null;
}

export type BlockReason = 'limit' | 'weekly' | 'schedule' | 'focus';
