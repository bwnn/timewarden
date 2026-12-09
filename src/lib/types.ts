// ============================================================
// Notification Rules
// ============================================================

/** A single notification rule */
export interface NotificationRule {
    /** Unique identifier (e.g., 'default-10pct' or generated ID) */
    id: string;
    /** Whether this rule is active */
    enabled: boolean;
    /** Trigger type */
    type: 'percentage' | 'time';
    /** For 'percentage': fires when this % of limit has been USED (0-100) */
    percentageUsed?: number;
    /** For 'time': fires when this many seconds REMAIN */
    timeRemainingSeconds?: number;
    /** Custom notification title (optional — defaults generated if omitted) */
    title?: string;
    /** Custom notification message (optional — defaults generated if omitted) */
    message?: string;
}

// ============================================================
// Domain Configuration
// ============================================================

/** Day of week: 0=Sunday ... 6=Saturday */
export type DayOfWeek = '0' | '1' | '2' | '3' | '4' | '5' | '6';

/**
 * A recurring blocked-hours window in local time.
 *
 * The window repeats on every listed day, from `start` until `end`. Both times
 * are "HH:MM". When `end` is at or before `start` the window crosses midnight:
 * it starts on a listed day and ends on the following day at `end`.
 * `start === end` is not a valid window.
 */
export interface BlockSchedule {
    /** Unique identifier (generated with `crypto.randomUUID()`) */
    id: string;
    /** Days the window starts on: 0=Sunday ... 6=Saturday */
    days: DayOfWeek[];
    /** Start time, "HH:MM" */
    start: string;
    /** End time, "HH:MM" */
    end: string;
}

/**
 * Why a site is currently blocked. When several reasons apply the priority is
 * `limit` > `weekly` > `group` > `schedule` > `focus`.
 */
export type BlockReason = 'limit' | 'weekly' | 'group' | 'schedule' | 'focus';

/**
 * A named group of site rules that share a daily and/or weekly time budget.
 *
 * Members contribute their usage to the group budget, but each member keeps
 * its own daily period: a rule's time is always taken from that rule's current
 * period date, which may differ between members when reset times differ.
 */
export interface SiteGroup {
    /** Unique identifier (generated with `crypto.randomUUID()`) */
    id: string;
    /** Display name, 1-40 characters after trimming, unique ignoring case */
    name: string;
    /** Member site rule patterns. A rule may belong to at most one group. */
    members: string[];
    /** Shared daily budget in seconds (null = no group daily limit) */
    dailyLimitSeconds: number | null;
    /** Shared weekly budget in seconds (null = no group weekly limit) */
    weeklyLimitSeconds: number | null;
    /** Whether the group budget is enforced */
    enabled: boolean;
}

/** Per-day override for a domain's limit and/or reset time */
export interface DayOverride {
    /** Override daily limit for this day in seconds (omit = use domain default) */
    limitSeconds?: number;
    /** Override reset time for this day, "HH:MM" (omit = use domain default) */
    resetTime?: string;
}

/** Configuration for a single tracked site rule */
export interface DomainConfig {
    /**
     * Site rule pattern, e.g. "youtube.com", "*.youtube.com" or
     * "youtube.com/shorts". See lib/domain-matcher.ts for the syntax.
     */
    domain: string;
    /** Default daily limit in seconds */
    dailyLimitSeconds: number;
    /** Optional weekly limit in seconds for this rule alone (null = none) */
    weeklyLimitSeconds: number | null;
    /** Whether tracking is active */
    enabled: boolean;
    /** ISO 8601 timestamp when this domain was added */
    createdAt: string;
    /** Max pause seconds per day (default: 300) */
    pauseAllowanceSeconds: number;
    /** Seconds to wait before a pause starts (0 = no delay, otherwise 5-60) */
    pauseDelaySeconds: number;
    /** Max pauses that can be started per period (0 = unlimited, otherwise 1-20) */
    maxPausesPerPeriod: number;
    /** Domain-level default reset time, "HH:MM" (null = use global) */
    resetTime: string | null;
    /** Per-day config overrides */
    dayOverrides: Partial<Record<DayOfWeek, DayOverride>>;
    /** Recurring blocked-hours windows for this site */
    blockSchedules: BlockSchedule[];
    /** Whether to use global notification rules (true) or domain-specific (false) */
    useGlobalNotifications: boolean;
    /** Per-domain notification rules (only used when useGlobalNotifications is false) */
    notificationRules?: NotificationRule[];
}

// ============================================================
// Usage Data
// ============================================================

/** A single tracking session */
export interface Session {
    /** ISO 8601 start time */
    startTime: string;
    /** ISO 8601 end time (null = currently active) */
    endTime: string | null;
    /** Finalized duration in seconds (updated on session end) */
    durationSeconds: number;
}

/** Usage data for a single domain within a single day/period */
export interface DomainUsage {
    /** Site rule pattern this usage belongs to */
    domain: string;
    /** Total active time in seconds */
    timeSpentSeconds: number;
    /** Number of navigations to this domain in this period */
    visitCount: number;
    /** Individual tracking sessions */
    sessions: Session[];
    /** Total paused time in seconds */
    pausedSeconds: number;
    /** Number of pauses started in this period */
    pauseCount: number;
    /** IMMUTABLE snapshot of the limit for this period in seconds */
    limitSeconds: number;
    /** IMMUTABLE snapshot of the reset time for this period */
    resetTime: string;
    /** Which notification rules have fired this period (maps rule ID -> fired) */
    notifications: Record<string, boolean>;
    /** Whether this domain is currently blocked */
    blocked: boolean;
    /** ISO 8601 timestamp when blocking occurred (null if not blocked) */
    blockedAt: string | null;
}

/** Usage data for a single calendar day */
export interface DailyUsage {
    /** "YYYY-MM-DD" — calendar date this period started on */
    date: string;
    /** Only domains that were actually visited this period */
    domains: DomainUsage[];
}

// ============================================================
// Settings
// ============================================================

export interface GlobalSettings {
    /** Default reset time "HH:MM" (default: "00:00") */
    resetTime: string;
    /** Whether browser notifications are enabled (master toggle — gates ALL notifications) */
    notificationsEnabled: boolean;
    /** Grace period before blocking in seconds (default: 60) */
    gracePeriodSeconds: number;
    /** UI theme preference */
    theme: 'light' | 'dark' | 'system';
    /** Day the weekly budget window starts on (default: Monday) */
    weekStartDay: DayOfWeek;
    /** Global default notification rules */
    notificationRules: NotificationRule[];
}

// ============================================================
// Persisted Runtime State
// ============================================================

/**
 * Pause bookkeeping for a single domain.
 * Persisted in storage.local so an event-page restart mid-pause does not
 * lose the paused seconds or the pending pause-end alarm.
 */
export interface PersistedPauseState {
    /** Timestamp (ms) when the pause started */
    pausedAt: number;
    /** Pause seconds already consumed in the period BEFORE this pause */
    previousPausedSeconds: number;
    /** Total pause allowance for this domain in seconds */
    allowanceSeconds: number;
    /** Period date ("YYYY-MM-DD") this pause is charged to */
    periodDate: string;
}

/**
 * Grace-period bookkeeping for a single domain.
 * Persisted in storage.local so an event-page restart during grace does not
 * lose the pending block — and so the block can be attributed to the period
 * the grace was started in, not whichever period is current when it ends.
 */
export interface PersistedGraceState {
    /** Timestamp (ms) when the grace period ends */
    endsAt: number;
    /** Period date ("YYYY-MM-DD") the grace period was started in */
    periodDate: string;
}

/**
 * A global focus session: every enabled tracked site is blocked until
 * `endsAt`. Persisted in storage.local so an event-page restart mid-session
 * does not end it, and so a backup import cannot cancel it.
 */
export interface FocusState {
    /** Timestamp (ms) when the session started */
    startedAt: number;
    /** Timestamp (ms) when the session ends */
    endsAt: number;
}

/**
 * Transient state that must survive an event-page restart.
 * Stored in storage.local under the top-level `runtimeState` key.
 */
export interface RuntimeState {
    /** domain -> pause state, present only while paused */
    pauses?: Record<string, PersistedPauseState>;
    /**
     * domain -> grace state, present only while counting down.
     * Older versions stored a bare timestamp here; those legacy entries have no
     * known period date and are dropped when grace is restored.
     */
    grace?: Record<string, PersistedGraceState | number>;
    /** Present only while a global focus session is active */
    focus?: FocusState;
}

// ============================================================
// Full Storage Shape
// ============================================================

export interface StorageSchema {
    /** All configured domains */
    domains: DomainConfig[];
    /** Rolling 30-day usage array, newest last */
    usage: DailyUsage[];
    /** Global settings */
    settings: GlobalSettings;
    /** Shared site groups */
    groups: SiteGroup[];
    /** Runtime state that outlives an event-page restart (storage.local only) */
    runtimeState?: RuntimeState;
}

// ============================================================
// Runtime State (in-memory only, NOT persisted)
// ============================================================

/** Per-tab state tracked in memory */
export interface TabState {
    /** Whether the tab is currently producing audio */
    audible: boolean;
}

/** In-memory tracking state for a single domain */
export interface DomainTracking {
    /** Timestamp (ms) when current tracking began (null = not tracking) */
    startedAt: number | null;
    /** Map of tabId -> tab state for all open tabs of this domain */
    tabs: Map<number, TabState>;
    /** Why we're currently tracking this domain */
    reason: 'focused' | 'audible' | null;
}

// ============================================================
// Messages (Background <-> UI)
// ============================================================

export type Message =
    | { type: 'GET_STATUS'; domain: string }
    | { type: 'GET_ALL_STATUS' }
    | { type: 'TOGGLE_PAUSE'; domain: string }
    | { type: 'GET_DASHBOARD_DATA'; range: '7d' | '14d' | '30d' }
    | { type: 'GET_SETTINGS' }
    | { type: 'GET_DOMAIN_CONFIGS' }
    | { type: 'SAVE_DOMAIN_CONFIG'; config: DomainConfig }
    | { type: 'REMOVE_DOMAIN'; domain: string }
    | { type: 'SAVE_GLOBAL_SETTINGS'; settings: GlobalSettings }
    | { type: 'GET_BLOCKED_STATUS'; domain: string }
    | { type: 'EXPORT_DATA' }
    | { type: 'IMPORT_DATA'; backupJson: string; includeUsage: boolean }
    | { type: 'START_FOCUS'; minutes: number }
    | { type: 'END_FOCUS' }
    | { type: 'GET_FOCUS_STATE' }
    | { type: 'SAVE_GROUP'; group: SiteGroup }
    | { type: 'REMOVE_GROUP'; id: string };

/** Response for the blocked page stats query */
export interface BlockedStatusResponse {
    domain: string;
    timeSpentSeconds: number;
    limitSeconds: number;
    visitCount: number;
    sessionCount: number;
    longestSessionSeconds: number;
    resetTime: string;
    blockedAt: string | null;
    /** Why the site is blocked, or null when it is not */
    blockReason: BlockReason | null;
    /** ISO 8601 timestamp when the current block ends (null when not blocked) */
    blockedUntil: string | null;
    /** Name of the site group the rule belongs to, if any */
    groupName: string | null;
}

export interface StatusResponse {
    domain: string;
    timeSpentSeconds: number;
    timeRemainingSeconds: number;
    /** Smallest remaining time across the daily, weekly and group budgets */
    effectiveRemainingSeconds: number;
    /** Which budget is currently the tightest */
    bindingBudget: 'daily' | 'weekly' | 'group' | 'groupWeekly';
    /** Total size of the binding budget (used for progress display) */
    effectiveLimitSeconds: number;
    /** Remaining time in this rule's own weekly budget (null = no weekly limit) */
    weeklyRemainingSeconds: number | null;
    /** Remaining time in the group's shared daily budget (null = no group daily limit) */
    groupRemainingSeconds: number | null;
    /** Name of the site group the rule belongs to, if any */
    groupName: string | null;
    limitSeconds: number;
    visitCount: number;
    sessionCount: number;
    isPaused: boolean;
    pauseRemainingSeconds: number;
    isBlocked: boolean;
    /** Why the site is currently blocked, or null when it is not */
    blockReason: BlockReason | null;
    /** ISO 8601 timestamp when the current block ends (null when not blocked) */
    blockedUntil: string | null;
    isTracking: boolean;
    trackingReason: 'focused' | 'audible' | null;
    /** Whether this domain is currently in its grace period (limit reached, not yet blocked) */
    isInGracePeriod: boolean;
    /** Seconds remaining in the grace period (0 if not in grace) */
    graceRemainingSeconds: number;
    /** Seconds to wait before a pause starts (0 = instant) */
    pauseDelaySeconds: number;
    /** Pauses started in this period */
    pausesUsed: number;
    /** Configured pause cap for this period (0 = unlimited) */
    maxPauses: number;
}

/** Why a pause could not be started. */
export type PauseRefusalReason =
    | 'disabled'
    | 'blocked'
    | 'no-allowance'
    | 'grace-period'
    | 'cap-reached';

/** Response from a TOGGLE_PAUSE message. */
export interface PauseToggleResponse {
    success: boolean;
    isPaused: boolean;
    pauseRemainingSeconds: number;
    /** Present when `success` is false. */
    reason?: PauseRefusalReason;
}

/**
 * Response for the focus-mode messages. `endsAt` is an ISO 8601 timestamp,
 * or null when no focus session is active.
 */
export interface FocusStateResponse {
    active: boolean;
    endsAt: string | null;
}
