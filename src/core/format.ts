/**
 * Duration and date formatting, in one place so the popup, settings,
 * dashboard, blocked page, badge and notifications never disagree.
 */

export type DurationStyle = 'short' | 'long' | 'clock';

function normaliseSeconds(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.floor(value));
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

/**
 * `short`: "1h 5m", "45m", "30s".
 * `long`: "1 h 5 min", "45 min", "30 s".
 * `clock`: "1:05:09", "5:09".
 */
export function formatDuration(seconds: number, style: DurationStyle): string {
    const total = normaliseSeconds(seconds);
    const hours = Math.floor(total / 3_600);
    const minutes = Math.floor((total % 3_600) / 60);
    const rest = total % 60;

    if (style === 'clock') {
        return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(rest)}` : `${minutes}:${pad2(rest)}`;
    }

    if (style === 'long') {
        if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
        if (minutes > 0) return `${minutes} min`;
        return `${rest} s`;
    }

    if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    if (minutes > 0) return `${minutes}m`;
    return `${rest}s`;
}

/**
 * A live countdown: a ticking clock under a day ("2:05:09"), days and hours
 * from one day on ("2d 22h"), where seconds would only be noise.
 */
export function formatCountdown(seconds: number): string {
    const total = normaliseSeconds(seconds);
    if (total < 86_400) return formatDuration(total, 'clock');
    const days = Math.floor(total / 86_400);
    const hours = Math.floor((total % 86_400) / 3_600);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

/** Toolbar badge text, at most four characters ("1h", "45m", "30s"). */
export function formatBadge(seconds: number): string {
    const total = normaliseSeconds(seconds);
    const hours = Math.floor(total / 3_600);
    if (hours > 0) return `${hours}h`;
    const minutes = Math.floor(total / 60);
    if (minutes > 0) return `${minutes}m`;
    return `${total}s`;
}

/**
 * Chart-axis durations: like `short`, but keeps the seconds of a mixed
 * duration so gridline labels stay distinct ("1m 30s", "1h 30m").
 */
export function formatAxisDuration(seconds: number): string {
    const total = normaliseSeconds(seconds);
    const hours = Math.floor(total / 3_600);
    const minutes = Math.floor((total % 3_600) / 60);
    const rest = total % 60;
    if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    if (minutes > 0) return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
    return `${rest}s`;
}

/** Local wall-clock "HH:MM" for a ms timestamp (or a Date). */
export function formatTime(value: number | Date): string {
    const date = value instanceof Date ? value : new Date(value);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
] as const;

/** Dashboard label for a "YYYY-MM-DD" date, e.g. "Mon, Jan 5". */
export function formatDate(date: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return date;
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return `${WEEKDAYS[parsed.getDay()]}, ${MONTHS[parsed.getMonth()]} ${parsed.getDate()}`;
}

/** Compact chart-axis label for a "YYYY-MM-DD" date, e.g. "Jan 5". */
export function formatShortDate(date: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return date;
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return `${MONTHS[parsed.getMonth()]} ${parsed.getDate()}`;
}
