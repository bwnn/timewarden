/**
 * Toolbar badge content.
 *
 * Priority: focus session, then the active tab's exemption, then its rule.
 * `countdown` tells the engine a seconds-level value is on screen, so it must
 * refresh every second instead of only on reconcile.
 */

import type { Evaluation } from '../core/evaluate';
import { focusBadgeText } from '../core/focus';
import { formatBadge } from '../core/format';
import type { Config, Runtime } from '../core/model';
import { ruleForUrl } from '../core/rules';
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

    const match = ruleForUrl(active.tab.url, config.rules);
    const status = match ? evaluation.rules[match.rule.id] : undefined;
    if (!status) return EMPTY;

    if (status.block) return { text: '!', color: BADGE_RED, countdown: false };
    if (status.grace) {
        return {
            text: formatBadge((status.grace.endsAt - now) / 1_000),
            color: BADGE_RED,
            countdown: true,
        };
    }

    return {
        text: formatBadge(status.remainingTodaySeconds),
        color: BADGE_NEUTRAL,
        countdown: status.remainingTodaySeconds < 60,
    };
}
