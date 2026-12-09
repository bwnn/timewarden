import { describe, expect, it } from 'vitest';
import type { DailyUsage, DomainConfig, DomainUsage, Session } from '$lib/types';
import { formatDate } from '$lib/utils';
import {
    aggregateByDomain,
    buildDaySummaries,
    buildDomainTimeSeries,
    computeBehavioralInsights,
    computeBlockingStats,
    computeSessionAnalytics,
    fillDateGaps,
    filterByRange,
    formatCompactTime,
    getDomainColor,
    getTodayUsage,
    getUniqueDomains,
} from './dashboard-utils';

function daysAgo(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() - days);
    return formatDate(date);
}

function session(start: Date, durationSeconds: number): Session {
    return {
        startTime: start.toISOString(),
        endTime: new Date(start.getTime() + durationSeconds * 1000).toISOString(),
        durationSeconds,
    };
}

function usage(domain: string, overrides: Partial<DomainUsage> = {}): DomainUsage {
    return {
        domain,
        timeSpentSeconds: 100,
        limitSeconds: 1800,
        visitCount: 1,
        sessions: [],
        pausedSeconds: 0,
        pauseCount: 0,
        resetTime: '00:00',
        notifications: {},
        blocked: false,
        blockedAt: null,
        ...overrides,
    };
}

describe('filterByRange', () => {
    it('keeps entries inside the last N days and drops the boundary day', () => {
        const usageData: DailyUsage[] = [
            { date: daysAgo(0), domains: [] },
            { date: daysAgo(6), domains: [] },
            { date: daysAgo(7), domains: [] },
            { date: daysAgo(8), domains: [] },
        ];

        expect(filterByRange(usageData, '7d').map((d) => d.date)).toEqual([daysAgo(0), daysAgo(6)]);
    });

    it('supports 14 and 30 day ranges', () => {
        const usageData: DailyUsage[] = [
            { date: daysAgo(13), domains: [] },
            { date: daysAgo(14), domains: [] },
            { date: daysAgo(29), domains: [] },
            { date: daysAgo(30), domains: [] },
        ];

        expect(filterByRange(usageData, '14d').map((d) => d.date)).toEqual([daysAgo(13)]);
        expect(filterByRange(usageData, '30d').map((d) => d.date)).toEqual([
            daysAgo(13),
            daysAgo(14),
            daysAgo(29),
        ]);
    });

    it('counts the range back from the newest current period date', () => {
        // 02:00 with a 04:00 reset -> the newest period date is yesterday
        const now = new Date(2026, 4, 12, 2, 0, 0);
        const configs: DomainConfig[] = [
            {
                domain: 'a.com',
                dailyLimitSeconds: 1800,
                weeklyLimitSeconds: null,
                enabled: true,
                createdAt: '2026-01-01T00:00:00.000Z',
                pauseAllowanceSeconds: 60,
                pauseDelaySeconds: 0,
                maxPausesPerPeriod: 0,
                resetTime: '04:00',
                dayOverrides: {},
                blockSchedules: [],
                useGlobalNotifications: true,
            },
        ];
        const usageData: DailyUsage[] = [
            { date: '2026-05-11', domains: [] }, // current period date
            { date: '2026-05-04', domains: [] }, // 7 periods back -> dropped
            { date: '2026-05-05', domains: [] }, // 6 periods back -> kept
        ];

        expect(filterByRange(usageData, '7d', configs, '00:00', now).map((d) => d.date)).toEqual([
            '2026-05-11',
            '2026-05-05',
        ]);
    });
});

describe('getTodayUsage', () => {
    const config = (domain: string, resetTime: string | null = null): DomainConfig => ({
        domain,
        dailyLimitSeconds: 1800,
        weeklyLimitSeconds: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        pauseAllowanceSeconds: 60,
        pauseDelaySeconds: 0,
        maxPausesPerPeriod: 0,
        resetTime,
        dayOverrides: {},
        blockSchedules: [],
        useGlobalNotifications: true,
    });

    it('finds the entry for the current calendar date', () => {
        const today = { date: daysAgo(0), domains: [] };
        expect(getTodayUsage([{ date: daysAgo(1), domains: [] }, today])).toBe(today);
    });

    it('returns null when there is no entry for today', () => {
        expect(getTodayUsage([{ date: daysAgo(1), domains: [] }])).toBeNull();
        expect(getTodayUsage([])).toBeNull();
    });

    it('uses each domain period date instead of the calendar date', () => {
        // 04:00 reset, 02:00 local time -> still in yesterday's period
        const now = new Date(2026, 4, 12, 2, 0, 0);
        const periodDate = formatDate(new Date(2026, 4, 11, 12, 0, 0));

        const usageData: DailyUsage[] = [
            { date: periodDate, domains: [usage('a.com', { timeSpentSeconds: 120 })] },
            { date: formatDate(now), domains: [usage('a.com', { timeSpentSeconds: 999 })] },
        ];

        const today = getTodayUsage(usageData, [config('a.com', '04:00')], '00:00', now);
        expect(today?.date).toBe(periodDate);
        expect(today?.domains.map((d) => d.timeSpentSeconds)).toEqual([120]);
    });

    it('merges domains whose periods resolve to different dates', () => {
        // 02:00: midnight-reset domain is on today's date, 04:00 domain on yesterday's
        const now = new Date(2026, 4, 12, 2, 0, 0);
        const yesterday = formatDate(new Date(2026, 4, 11, 12, 0, 0));
        const today = formatDate(now);

        const usageData: DailyUsage[] = [
            { date: yesterday, domains: [usage('late.com', { timeSpentSeconds: 10 })] },
            { date: today, domains: [usage('early.com', { timeSpentSeconds: 20 })] },
        ];

        const result = getTodayUsage(
            usageData,
            [config('early.com'), config('late.com', '04:00')],
            '00:00',
            now,
        );

        expect(result?.domains.map((d) => d.domain)).toEqual(['early.com', 'late.com']);
    });

    it('only reports configured domains and drops removed ones', () => {
        const now = new Date(2026, 4, 12, 12, 0, 0);
        const usageData: DailyUsage[] = [
            {
                date: formatDate(now),
                domains: [usage('kept.com'), usage('removed.com'), usage('kept.com')],
            },
        ];

        const result = getTodayUsage(
            usageData,
            [config('kept.com'), config('other.com')],
            '00:00',
            now,
        );
        expect(result?.domains.map((d) => d.domain)).toEqual(['kept.com']);
    });

    it('returns null when no configured domain has usage in its current period', () => {
        const now = new Date(2026, 4, 12, 12, 0, 0);
        const usageData: DailyUsage[] = [
            { date: formatDate(new Date(2026, 4, 11, 12, 0, 0)), domains: [usage('a.com')] },
        ];

        expect(getTodayUsage(usageData, [config('a.com')], '00:00', now)).toBeNull();
    });
});

describe('buildDaySummaries', () => {
    it('totals time across domains and copies session metadata', () => {
        const s = session(new Date(2026, 0, 5, 10, 0), 60);
        const summaries = buildDaySummaries([
            {
                date: '2026-01-05',
                domains: [
                    usage('a.com', { timeSpentSeconds: 120, sessions: [s] }),
                    usage('b.com', { timeSpentSeconds: 80 }),
                ],
            },
        ]);

        expect(summaries).toHaveLength(1);
        expect(summaries[0].date).toBe('2026-01-05');
        expect(summaries[0].totalSeconds).toBe(200);
        expect(summaries[0].domains).toHaveLength(2);
        expect(summaries[0].domains[0].sessionCount).toBe(1);
        expect(summaries[0].domains[1].sessionCount).toBe(0);
    });

    it('returns an empty list for empty usage', () => {
        expect(buildDaySummaries([])).toEqual([]);
    });
});

describe('aggregateByDomain', () => {
    it('aggregates totals, active days and session statistics', () => {
        const usageData: DailyUsage[] = [
            {
                date: '2026-01-05',
                domains: [
                    usage('a.com', {
                        timeSpentSeconds: 100,
                        visitCount: 2,
                        blocked: true,
                        sessions: [session(new Date(2026, 0, 5, 10, 0), 40)],
                    }),
                    usage('b.com', { timeSpentSeconds: 300, visitCount: 1 }),
                ],
            },
            {
                date: '2026-01-06',
                domains: [
                    usage('a.com', {
                        timeSpentSeconds: 200,
                        visitCount: 1,
                        sessions: [session(new Date(2026, 0, 6, 10, 0), 90)],
                    }),
                ],
            },
        ];

        const aggregates = aggregateByDomain(usageData);

        // Equal totals keep insertion order (a.com appears first).
        expect(aggregates.map((a) => a.domain)).toEqual(['a.com', 'b.com']);

        const b = aggregates.find((a) => a.domain === 'b.com');
        expect(b).toMatchObject({
            totalSeconds: 300,
            dailyAverageSeconds: 150, // averaged over both usage days, not just active days
            totalSessions: 0,
            totalVisits: 1,
            daysActive: 1,
            daysBlocked: 0,
            longestSessionSeconds: 0,
            averageSessionSeconds: 0,
        });

        const a = aggregates.find((a) => a.domain === 'a.com');
        expect(a).toMatchObject({
            totalSeconds: 300,
            dailyAverageSeconds: 150,
            totalSessions: 2,
            totalVisits: 3,
            daysActive: 2,
            daysBlocked: 1,
            longestSessionSeconds: 90,
            averageSessionSeconds: 65,
        });
    });

    it('sorts by total time descending and handles empty input', () => {
        const aggregates = aggregateByDomain([
            {
                date: '2026-01-05',
                domains: [
                    usage('small.com', { timeSpentSeconds: 10 }),
                    usage('big.com', { timeSpentSeconds: 50 }),
                ],
            },
        ]);

        expect(aggregates.map((a) => a.domain)).toEqual(['big.com', 'small.com']);
        expect(aggregateByDomain([])).toEqual([]);
    });
});

describe('fillDateGaps', () => {
    it('returns one entry per day ending today, filling gaps with zeros', () => {
        const today = daysAgo(0);
        const filled = fillDateGaps([{ date: today, totalSeconds: 42, domains: [] }], '7d');

        expect(filled).toHaveLength(7);
        expect(filled[6]).toEqual({ date: today, totalSeconds: 42, domains: [] });
        expect(filled[0]).toEqual({ date: daysAgo(6), totalSeconds: 0, domains: [] });
    });

    it('supports the 14 and 30 day ranges', () => {
        expect(fillDateGaps([], '14d')).toHaveLength(14);
        expect(fillDateGaps([], '30d')).toHaveLength(30);
        expect(fillDateGaps([], '30d')[29].date).toBe(daysAgo(0));
    });

    it('ends the window at the given period date', () => {
        const filled = fillDateGaps([], '7d', '2026-05-11');
        expect(filled[0].date).toBe('2026-05-05');
        expect(filled[6].date).toBe('2026-05-11');
    });
});

describe('getUniqueDomains and buildDomainTimeSeries', () => {
    const usageData: DailyUsage[] = [
        { date: '2026-01-05', domains: [usage('b.com'), usage('a.com')] },
        { date: '2026-01-06', domains: [usage('a.com')] },
    ];

    it('lists unique domains sorted alphabetically', () => {
        expect(getUniqueDomains(usageData)).toEqual(['a.com', 'b.com']);
        expect(getUniqueDomains([])).toEqual([]);
    });

    it('builds one series per domain aligned with the filled summaries', () => {
        const filled = buildDaySummaries([
            { date: '2026-01-05', domains: [usage('a.com', { timeSpentSeconds: 10 })] },
            {
                date: '2026-01-06',
                domains: [
                    usage('a.com', { timeSpentSeconds: 20 }),
                    usage('b.com', { timeSpentSeconds: 5 }),
                ],
            },
        ]);

        const series = buildDomainTimeSeries(filled, ['a.com', 'b.com']);
        expect(series.get('a.com')).toEqual([10, 20]);
        expect(series.get('b.com')).toEqual([0, 5]);
    });
});

describe('computeSessionAnalytics', () => {
    const usageData: DailyUsage[] = [
        {
            date: '2026-01-05',
            domains: [
                usage('a.com', {
                    sessions: [
                        session(new Date(2026, 0, 5, 9, 30), 60),
                        session(new Date(2026, 0, 5, 14, 0), 120),
                    ],
                }),
                usage('b.com', {
                    sessions: [session(new Date(2026, 0, 5, 14, 30), 30)],
                }),
            ],
        },
    ];

    it('aggregates all domains by default', () => {
        const analytics = computeSessionAnalytics(usageData);

        expect(analytics.domain).toBe('All domains');
        expect(analytics.totalSessions).toBe(3);
        expect(analytics.sessionsByHour[9]).toBe(1);
        expect(analytics.sessionsByHour[14]).toBe(2);
        expect(analytics.sessionsByDay[1]).toBe(3); // 2026-01-05 is a Monday
        expect(analytics.longestSessionSeconds).toBe(120);
        expect(analytics.averageSessionSeconds).toBe(70);
        // Gaps: 09:30 -> 14:00 (16200s) and 14:00 -> 14:30 (1800s), averaged = 9000s.
        expect(analytics.avgTimeBetweenSessions).toBe(9000);
    });

    it('filters by domain when one is provided', () => {
        const analytics = computeSessionAnalytics(usageData, 'a.com');

        expect(analytics.domain).toBe('a.com');
        expect(analytics.totalSessions).toBe(2);
        expect(analytics.sessionsByHour[14]).toBe(1);
        expect(analytics.avgTimeBetweenSessions).toBe(16200);
    });

    it('returns zeros when there are no sessions', () => {
        const analytics = computeSessionAnalytics([]);

        expect(analytics.totalSessions).toBe(0);
        expect(analytics.longestSessionSeconds).toBe(0);
        expect(analytics.averageSessionSeconds).toBe(0);
        expect(analytics.avgTimeBetweenSessions).toBe(0);
        expect(analytics.sessionsByHour).toHaveLength(24);
        expect(analytics.sessionsByDay).toHaveLength(7);
    });
});

describe('computeBlockingStats', () => {
    it('counts blocks, groups them by hour and tracks under-limit streaks', () => {
        const blockedAt = new Date(2026, 0, 6, 15, 0).toISOString();
        const stats = computeBlockingStats([
            {
                date: '2026-01-05',
                domains: [usage('a.com')],
            },
            {
                date: '2026-01-06',
                domains: [
                    usage('a.com', { blocked: true, blockedAt }),
                    usage('b.com', { blocked: true, blockedAt }),
                ],
            },
            {
                date: '2026-01-07',
                domains: [usage('a.com')],
            },
        ]);

        expect(stats.totalBlocks).toBe(2);
        expect(stats.blocksByHour[15]).toBe(2);
        // 2 blocks over 3 days -> 2 / (3 / 7) = 4.666... -> 4.7
        expect(stats.blocksPerWeek).toBe(4.7);
        expect(stats.currentUnderLimitStreak).toBe(1);
        expect(stats.longestUnderLimitStreak).toBe(1);
        expect(stats.blocksByDomain).toEqual([
            { domain: 'a.com', count: 1 },
            { domain: 'b.com', count: 1 },
        ]);
    });

    it('reports the longest streak even when the current one is shorter', () => {
        const stats = computeBlockingStats([
            { date: '2026-01-01', domains: [] },
            { date: '2026-01-02', domains: [] },
            { date: '2026-01-03', domains: [] },
            {
                date: '2026-01-04',
                domains: [
                    usage('a.com', {
                        blocked: true,
                        blockedAt: new Date(2026, 0, 4, 8, 0).toISOString(),
                    }),
                ],
            },
            { date: '2026-01-05', domains: [] },
        ]);

        expect(stats.longestUnderLimitStreak).toBe(3);
        expect(stats.currentUnderLimitStreak).toBe(1);
    });

    it('ignores blocked entries without a blockedAt timestamp', () => {
        const stats = computeBlockingStats([
            { date: '2026-01-05', domains: [usage('a.com', { blocked: true })] },
        ]);

        expect(stats.totalBlocks).toBe(0);
        expect(stats.blocksByDomain).toEqual([]);
        expect(stats.currentUnderLimitStreak).toBe(0);
    });

    it('returns an empty shape for no usage', () => {
        const stats = computeBlockingStats([]);

        expect(stats.totalBlocks).toBe(0);
        expect(stats.blocksPerWeek).toBe(0);
        expect(stats.blocksByHour).toHaveLength(24);
        expect(stats.blocksByDomain).toEqual([]);
    });
});

describe('computeBehavioralInsights', () => {
    const usageData: DailyUsage[] = [
        {
            // Monday
            date: '2026-01-05',
            domains: [
                usage('a.com', {
                    timeSpentSeconds: 100,
                    visitCount: 5,
                    limitSeconds: 200,
                    sessions: [session(new Date(2026, 0, 5, 10, 0), 100)],
                }),
            ],
        },
        {
            // Saturday
            date: '2026-01-10',
            domains: [
                usage('a.com', {
                    timeSpentSeconds: 200,
                    visitCount: 1,
                    limitSeconds: 100,
                    sessions: [session(new Date(2026, 0, 10, 20, 0), 200)],
                }),
                usage('b.com', {
                    timeSpentSeconds: 50,
                    visitCount: 0,
                    limitSeconds: 500,
                    sessions: [session(new Date(2026, 0, 10, 21, 0), 50)],
                }),
            ],
        },
    ];

    it('computes domain, weekday/weekend and time-saved totals', () => {
        const insights = computeBehavioralInsights(usageData);

        expect(insights.mostUsedDomain).toBe('a.com');
        expect(insights.mostUsedDomainSeconds).toBe(300);
        // a.com: 6 visits over 2 active days = 3/day; b.com: 0.
        expect(insights.mostCompulsiveDomain).toBe('a.com');
        expect(insights.mostCompulsiveVisitsPerDay).toBe(3);
        expect(insights.usageByHour[10]).toBe(100);
        expect(insights.usageByHour[20]).toBe(200);
        expect(insights.usageByHour[21]).toBe(50);
        expect(insights.weekdayAvgSeconds).toBe(100);
        expect(insights.weekendAvgSeconds).toBe(250);
        // Monday: 200 - 100 = 100 saved. Saturday a.com over limit -> none;
        // b.com: 500 - 50 = 450 saved.
        expect(insights.totalTimeSavedSeconds).toBe(550);
    });

    it('returns empty insights for no usage', () => {
        const insights = computeBehavioralInsights([]);

        expect(insights.mostUsedDomain).toBeNull();
        expect(insights.mostUsedDomainSeconds).toBe(0);
        expect(insights.mostCompulsiveDomain).toBeNull();
        expect(insights.weekdayAvgSeconds).toBe(0);
        expect(insights.weekendAvgSeconds).toBe(0);
        expect(insights.totalTimeSavedSeconds).toBe(0);
    });
});

describe('color and formatting helpers', () => {
    it('getDomainColor wraps around the palette', () => {
        expect(getDomainColor('a.com', 0)).toBe('#3b82f6');
        expect(getDomainColor('b.com', 1)).toBe('#ef4444');
        expect(getDomainColor('a.com', 10)).toBe('#3b82f6');
    });

    it('formatCompactTime uses hours, minutes or seconds', () => {
        expect(formatCompactTime(3600)).toBe('1h');
        expect(formatCompactTime(9000)).toBe('2.5h');
        expect(formatCompactTime(1800)).toBe('30m');
        expect(formatCompactTime(30)).toBe('30s');
        expect(formatCompactTime(0)).toBe('0s');
    });
});
