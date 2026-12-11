/**
 * Toolbar badge content.
 *
 * Priority: focus session, then the active tab's exemption, then the active
 * tab's rules. A blocked matching rule wins; otherwise the smallest remaining
 * today is shown. `countdown` tells the engine a seconds-level value is on
 * screen, so it must refresh every second instead of only on reconcile.
 */

import type { Evaluation, RuleStatus } from '../core/evaluate';
import { focusBadgeText } from '../core/focus';
import { formatBadge } from '../core/format';
import type { Config, Runtime } from '../core/model';
import { rulesForUrl } from '../core/rules';
import { BADGE_NEUTRAL, BADGE_PURPLE, BADGE_RED } from './effects';
import type { TabTracker } from './tracker';
import { withoutFragment } from './url';

export interface BadgeState {
    text: string;
    color: string;
    /** A seconds-level countdown is visible; refresh every second. */
    countdown: boolean;
}

export interface BadgeInput {
    config: Config;
    runtime: Runtime;
    tracker: TabTracker;
    evaluation: Evaluation;
    now: number;
}

const EMPTY: BadgeState = { text: '', color: BADGE_NEUTRAL, countdown: false };

export function badgeFor(input: BadgeInput): BadgeState {
    const { config, runtime, tracker, evaluation, now } = input;

    if (evaluation.focus) {
        return {
            text: focusBadgeText(evaluation.focus, now),
            color: BADGE_PURPLE,
            countdown: false,
        };
    }

    const active = tracker.activeTab();
    if (!active) return EMPTY;

    const exemption = runtime.exemption;
    if (
        exemption &&
        exemption.tabId === active.tabId &&
        exemption.startsAt <= now &&
        withoutFragment(active.tab.url) === exemption.url
    ) {
        return {
            text: formatBadge(evaluation.exemptLeftSeconds),
            color: BADGE_PURPLE,
            countdown: true,
        };
    }

    let blocked: RuleStatus | null = null;
    let smallest: RuleStatus | null = null;
    for (const { rule } of rulesForUrl(active.tab.url, config.rules)) {
        const status = evaluation.rules[rule.id];
        if (!status) continue;
        if (status.block) {
            blocked = status;
            break;
        }
        if (!smallest || status.remainingTodaySeconds < smallest.remainingTodaySeconds) {
            smallest = status;
        }
    }

    if (blocked) return { text: '!', color: BADGE_RED, countdown: false };
    if (!smallest) return EMPTY;

    if (smallest.grace) {
        return {
            text: formatBadge((smallest.grace.endsAt - now) / 1_000),
            color: BADGE_RED,
            countdown: true,
        };
    }

    return {
        text: formatBadge(smallest.remainingTodaySeconds),
        color: BADGE_NEUTRAL,
        countdown: smallest.remainingTodaySeconds < 60,
    };
}
