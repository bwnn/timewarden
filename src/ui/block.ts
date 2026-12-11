/**
 * Block-reason copy and time labels, shared by the popup and the blocked page.
 *
 * The blocked page renders its heading and explanation from this one table, so
 * every surface describes a reason the same way.
 */

import { formatDate, formatTime } from '$core/format';
import type { BlockReason } from '$core/model';
import { isoDate } from '$core/periods';

export interface BlockCopy {
    /** Blocked-page heading. */
    heading: string;
    /** Blocked-page explanation. */
    explanation: string;
    /** Short label for tight spaces such as the popup. */
    short: string;
}

export const BLOCK_COPY: Record<BlockReason, BlockCopy> = {
    dailyLimit: {
        heading: "Time's up for today",
        short: 'Daily limit reached',
        explanation:
            'You have used all of this rule’s time for today. It becomes available again after the next reset.',
    },
    weeklyLimit: {
        heading: 'Weekly allowance used up',
        short: 'Weekly limit reached',
        explanation:
            'This rule has used its allowance for the week. It becomes available again when the week resets.',
    },
    blockedHours: {
        heading: 'Blocked hours',
        short: 'Blocked by a schedule',
        explanation:
            'This rule is inside a blocked-hours window. It becomes available again when the window ends.',
    },
    focus: {
        heading: 'Focus mode is on',
        short: 'Focus session active',
        explanation:
            'Every rule is blocked while a focus session runs. End the session or wait for it to finish.',
    },
};

/** Lower-case phrase for a compact breakdown, e.g. "3 daily limit". */
export const BLOCK_REASON_LABEL: Record<BlockReason, string> = {
    dailyLimit: 'daily limit',
    weeklyLimit: 'weekly limit',
    blockedHours: 'blocked hours',
    focus: 'focus',
};

/** Shown when the query string names a rule that no longer exists. */
export const GENERIC_BLOCK_COPY: BlockCopy = {
    heading: 'This page is blocked',
    short: 'Blocked',
    explanation: 'TimeWarden is blocking this page.',
};

/** Shown when a block lifted while the blocked page was open. */
export const AVAILABLE_COPY: BlockCopy = {
    heading: 'Available again',
    short: 'Available',
    explanation: 'The block has lifted while this page was open. You can go back to the site.',
};

export function blockCopy(reason: BlockReason): BlockCopy {
    return BLOCK_COPY[reason];
}

/** "14:05" today, or "Mon, Jan 5, 14:05" on another local day. */
export function untilLabel(until: number | null, now: number): string | null {
    if (until === null) return null;
    const target = new Date(until);
    const current = new Date(now);
    const sameDay =
        target.getFullYear() === current.getFullYear() &&
        target.getMonth() === current.getMonth() &&
        target.getDate() === current.getDate();

    return sameDay ? formatTime(target) : `${formatDate(isoDate(target))}, ${formatTime(target)}`;
}
