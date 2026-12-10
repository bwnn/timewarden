import { describe, expect, it } from 'vitest';
import {
    type BackupFile,
    buildBackup,
    mergeImportedUsage,
    parseBackup,
    summarizeBackup,
} from './backup';
import { MAX_USAGE_DAYS } from './constants';
import type { DailyUsage, DomainUsage } from './types';

function makeDomain(overrides: Record<string, unknown> = {}) {
    return {
        domain: 'example.com',
        dailyLimitSeconds: 1800,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        pauseAllowanceSeconds: 300,
        resetTime: null,
        dayOverrides: {},
        useGlobalNotifications: true,
        ...overrides,
    };
}

function makeSettings(overrides: Record<string, unknown> = {}) {
    return {
        resetTime: '04:00',
        notificationsEnabled: true,
        gracePeriodSeconds: 60,
        theme: 'system',
        notificationRules: [],
        ...overrides,
    };
}

function makeDomainUsage(overrides: Record<string, unknown> = {}) {
    return {
        domain: 'example.com',
        timeSpentSeconds: 600,
        visitCount: 3,
        sessions: [
            {
                startTime: '2026-01-01T10:00:00.000Z',
                endTime: '2026-01-01T10:10:00.000Z',
                durationSeconds: 600,
            },
        ],
        pausedSeconds: 0,
        pauseCount: 0,
        limitSeconds: 1800,
        resetTime: '04:00',
        notifications: {},
        blocked: false,
        blockedAt: null,
        ...overrides,
    };
}

function makeBackup(overrides: Record<string, unknown> = {}) {
    return {
        format: 'timewarden-backup',
        schemaVersion: 1,
        exportedAt: '2026-02-01T12:00:00.000Z',
        extensionVersion: '1.0.0',
        data: {
            domains: [makeDomain()],
            settings: makeSettings(),
            usage: [
                {
                    date: '2026-01-31',
                    domains: [makeDomainUsage()],
                },
            ],
            groups: [],
        },
        ...overrides,
    };
}

function parseOk(value: unknown): BackupFile {
    const result = parseBackup(JSON.stringify(value));
    if (!result.ok) throw new Error(`Expected a valid backup, got: ${result.error}`);
    return result.backup;
}

function parseError(value: unknown): string {
    const result = parseBackup(JSON.stringify(value));
    if (result.ok) throw new Error('Expected the backup to be rejected');
    return result.error;
}

describe('parseBackup', () => {
    it('parses a valid backup', () => {
        const backup = parseOk(makeBackup());

        expect(backup.format).toBe('timewarden-backup');
        expect(backup.schemaVersion).toBe(1);
        expect(backup.data.domains).toHaveLength(1);
        expect(backup.data.domains[0].domain).toBe('example.com');
        expect(backup.data.settings.resetTime).toBe('04:00');
        expect(backup.data.usage[0].domains[0].timeSpentSeconds).toBe(600);
    });

    it('rejects invalid JSON', () => {
        const result = parseBackup('{not json');
        expect(result).toEqual({ ok: false, error: 'This file is not valid JSON.' });
    });

    it('rejects a file without the backup format marker', () => {
        expect(parseError({ ...makeBackup(), format: 'something-else' })).toContain(
            'not a TimeWarden backup',
        );
    });

    it('rejects a backup from a newer schema version', () => {
        expect(parseError({ ...makeBackup(), schemaVersion: 99 })).toContain(
            'newer version of TimeWarden',
        );
    });

    it('treats a missing schema version as version 1', () => {
        const raw = makeBackup();
        delete (raw as Record<string, unknown>).schemaVersion;
        expect(parseOk(raw).schemaVersion).toBe(1);
    });

    it('drops unknown extra properties instead of rejecting them', () => {
        const raw = makeBackup({
            extra: 'top-level',
            data: {
                extra: true,
                domains: [makeDomain({ extra: 1 })],
                settings: makeSettings({ extra: 2 }),
                usage: [
                    {
                        date: '2026-01-31',
                        extra: 3,
                        domains: [makeDomainUsage({ extra: 4 })],
                    },
                ],
            },
        });

        const backup = parseOk(raw);
        expect('extra' in backup).toBe(false);
        expect('extra' in backup.data).toBe(false);
        expect('extra' in backup.data.domains[0]).toBe(false);
        expect('extra' in backup.data.settings).toBe(false);
        expect('extra' in backup.data.usage[0]).toBe(false);
        expect('extra' in backup.data.usage[0].domains[0]).toBe(false);
    });

    describe('domain validation', () => {
        it('accepts site rule patterns', () => {
            const backup = parseOk(
                makeBackup({
                    data: {
                        ...makeBackup().data,
                        domains: [makeDomain({ domain: '*.example.com/shorts' })],
                    },
                }),
            );
            expect(backup.data.domains[0]?.domain).toBe('*.example.com/shorts');
        });

        it('rejects an invalid site pattern', () => {
            expect(
                parseError(
                    makeBackup({
                        data: {
                            ...makeBackup().data,
                            domains: [makeDomain({ domain: 'https://example.com' })],
                        },
                    }),
                ),
            ).toContain('Domain #1 ("https://example.com"): not a valid site pattern.');
        });

        it('rejects a daily limit outside 1 second .. 24 hours', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ dailyLimitSeconds: 0 })],
            };
            expect(parseError({ ...backup, data })).toContain(
                'Domain #1 ("example.com"): daily limit must be between 1 second and 24 hours.',
            );
        });

        it('rejects a non-numeric daily limit', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ dailyLimitSeconds: '1800' })],
            };
            expect(parseError({ ...backup, data })).toContain(
                'daily limit must be a finite number',
            );
        });

        it('rejects a pause allowance outside 0 .. 3600', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ pauseAllowanceSeconds: 3601 })],
            };
            expect(parseError({ ...backup, data })).toContain(
                'pause allowance must be between 0 and 3600 seconds',
            );
        });

        it('rejects a malformed reset time', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ resetTime: '25:00' })],
            };
            expect(parseError({ ...backup, data })).toContain(
                'Domain #1 ("example.com"): reset time must be in HH:MM format.',
            );
        });

        it('rejects a day override key outside 0-6', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ dayOverrides: { '7': { limitSeconds: 60 } } })],
            };
            expect(parseError({ ...backup, data })).toContain('is not a day of the week');
        });

        it('rejects an invalid day override value', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ dayOverrides: { '1': { limitSeconds: 0 } } })],
            };
            expect(parseError({ ...backup, data })).toContain(
                'day override "1" limit must be between 1 second and 24 hours',
            );
        });

        it('rejects a non-boolean enabled flag', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain({ enabled: 'yes' })],
            };
            expect(parseError({ ...backup, data })).toContain('"enabled" must be true or false');
        });

        it('rejects a malformed notification rule', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                settings: makeSettings({
                    notificationRules: [
                        { id: 'r', enabled: true, type: 'percentage', percentageUsed: 150 },
                    ],
                }),
            };
            expect(parseError({ ...backup, data })).toContain(
                'percentage used must be between 0 and 100',
            );
        });

        it('rejects duplicate domains', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                domains: [makeDomain(), makeDomain()],
            };
            expect(parseError({ ...backup, data })).toContain('Duplicate domain "example.com"');
        });
    });

    describe('settings validation', () => {
        it('rejects a malformed reset time', () => {
            const backup = makeBackup();
            const data = { ...backup.data, settings: makeSettings({ resetTime: '4:00' }) };
            expect(parseError({ ...backup, data })).toContain(
                'Settings: reset time must be in HH:MM format.',
            );
        });

        it('rejects a grace period outside 0 .. 3600', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                settings: makeSettings({ gracePeriodSeconds: -1 }),
            };
            expect(parseError({ ...backup, data })).toContain(
                'Settings: grace period must be between 0 and 3600 seconds.',
            );
        });

        it('rejects an unknown theme', () => {
            const backup = makeBackup();
            const data = { ...backup.data, settings: makeSettings({ theme: 'neon' }) };
            expect(parseError({ ...backup, data })).toContain(
                'Settings: theme must be "light", "dark" or "system".',
            );
        });

        it('rejects notification rules that are not a list', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                settings: makeSettings({ notificationRules: null }),
            };
            expect(parseError({ ...backup, data })).toContain(
                'Settings: notification rules must be a list.',
            );
        });
    });

    describe('usage validation', () => {
        it('rejects a malformed date', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                usage: [{ date: '31-01-2026', domains: [] }],
            };
            expect(parseError({ ...backup, data })).toContain(
                'Usage day #1: date must be in YYYY-MM-DD format.',
            );
        });

        it('rejects negative numbers', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                usage: [
                    {
                        date: '2026-01-31',
                        domains: [makeDomainUsage({ timeSpentSeconds: -5 })],
                    },
                ],
            };
            expect(parseError({ ...backup, data })).toContain('time spent must not be negative');
        });

        it('rejects non-numeric numbers', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                usage: [
                    {
                        date: '2026-01-31',
                        domains: [makeDomainUsage({ visitCount: '3' })],
                    },
                ],
            };
            expect(parseError({ ...backup, data })).toContain(
                'visit count must be a finite number',
            );
        });

        it('rejects malformed sessions', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                usage: [
                    {
                        date: '2026-01-31',
                        domains: [
                            makeDomainUsage({
                                sessions: [{ startTime: 1, endTime: null, durationSeconds: 0 }],
                            }),
                        ],
                    },
                ],
            };
            expect(parseError({ ...backup, data })).toContain(
                'session #1: start time must be text',
            );
        });

        it('rejects non-boolean notification flags', () => {
            const backup = makeBackup();
            const data = {
                ...backup.data,
                usage: [
                    {
                        date: '2026-01-31',
                        domains: [makeDomainUsage({ notifications: { r: 'yes' } })],
                    },
                ],
            };
            expect(parseError({ ...backup, data })).toContain(
                'notification "r" must be true or false',
            );
        });
    });

    describe('pause friction fields', () => {
        it('defaults the new fields when they are missing from a v2 backup', () => {
            const backup = parseOk(makeBackup({ schemaVersion: 2 }));

            expect(backup.data.domains[0].pauseDelaySeconds).toBe(0);
            expect(backup.data.domains[0].maxPausesPerPeriod).toBe(0);
            expect(backup.data.usage[0].domains[0].pauseCount).toBe(0);
        });

        it('adds the new fields when migrating a v1 backup', () => {
            const backup = parseOk(makeBackup());

            expect(backup.schemaVersion).toBe(1);
            expect(backup.data.domains[0].pauseDelaySeconds).toBe(0);
            expect(backup.data.domains[0].maxPausesPerPeriod).toBe(0);
            expect(backup.data.usage[0].domains[0].pauseCount).toBe(0);
        });

        it('accepts valid pause-friction values', () => {
            const backup = parseOk(
                makeBackup({
                    schemaVersion: 2,
                    data: {
                        ...makeBackup().data,
                        domains: [makeDomain({ pauseDelaySeconds: 10, maxPausesPerPeriod: 3 })],
                        usage: [
                            {
                                date: '2026-01-31',
                                domains: [makeDomainUsage({ pauseCount: 2 })],
                            },
                        ],
                    },
                }),
            );

            expect(backup.data.domains[0].pauseDelaySeconds).toBe(10);
            expect(backup.data.domains[0].maxPausesPerPeriod).toBe(3);
            expect(backup.data.usage[0].domains[0].pauseCount).toBe(2);
        });

        it.each([1, 3, 4, 61])('rejects pause delay %i seconds', (pauseDelaySeconds) => {
            const backup = makeBackup({ schemaVersion: 2 });
            const data = {
                ...backup.data,
                domains: [makeDomain({ pauseDelaySeconds })],
            };

            expect(parseError({ ...backup, data })).toContain(
                'pause delay must be 0 (off) or between 5 and 60 seconds',
            );
        });

        it.each([-1, 21, 2.5])('rejects max pauses per period %d', (maxPausesPerPeriod) => {
            const backup = makeBackup({ schemaVersion: 2 });
            const data = {
                ...backup.data,
                domains: [makeDomain({ maxPausesPerPeriod })],
            };

            expect(parseError({ ...backup, data })).toContain(
                'max pauses per period must be between 0 and 20',
            );
        });

        it.each([-1, 1.5])('rejects pause count %j', (pauseCount) => {
            const backup = makeBackup({ schemaVersion: 2 });
            const data = {
                ...backup.data,
                usage: [
                    {
                        date: '2026-01-31',
                        domains: [makeDomainUsage({ pauseCount })],
                    },
                ],
            };

            expect(parseError({ ...backup, data })).toContain(
                'pause count must be a whole number of 0 or more',
            );
        });
    });

    describe('blocked hours', () => {
        function makeWindow(overrides: Record<string, unknown> = {}) {
            return {
                id: 'window-1',
                days: ['1', '2', '3'],
                start: '09:00',
                end: '17:00',
                ...overrides,
            };
        }

        function backupWithWindows(windows: unknown[]) {
            return makeBackup({
                schemaVersion: 3,
                data: {
                    ...makeBackup().data,
                    domains: [makeDomain({ blockSchedules: windows })],
                },
            });
        }

        it('defaults to an empty list when the field is missing', () => {
            expect(
                parseOk(makeBackup({ schemaVersion: 3 })).data.domains[0].blockSchedules,
            ).toEqual([]);
        });

        it('accepts valid windows', () => {
            const backup = parseOk(
                backupWithWindows([
                    makeWindow(),
                    makeWindow({ id: 'window-2', days: ['5'], start: '22:00', end: '02:00' }),
                ]),
            );

            expect(backup.data.domains[0].blockSchedules).toEqual([
                { id: 'window-1', days: ['1', '2', '3'], start: '09:00', end: '17:00' },
                { id: 'window-2', days: ['5'], start: '22:00', end: '02:00' },
            ]);
        });

        it('rejects a window without a day', () => {
            expect(parseError(backupWithWindows([makeWindow({ days: [] })]))).toContain(
                'select at least one day',
            );
        });

        it('rejects duplicate days', () => {
            expect(parseError(backupWithWindows([makeWindow({ days: ['1', '1'] })]))).toContain(
                'listed more than once',
            );
        });

        it('rejects a day outside 0-6', () => {
            expect(parseError(backupWithWindows([makeWindow({ days: ['7'] })]))).toContain(
                'days must be between 0 (Sunday) and 6',
            );
        });

        it.each([
            ['start', '9:00'],
            ['start', '24:00'],
            ['end', '17:60'],
            ['end', 'nope'],
        ])('rejects a malformed %s time (%s)', (field, time) => {
            expect(parseError(backupWithWindows([makeWindow({ [field]: time })]))).toContain(
                'must be in HH:MM format',
            );
        });

        it('rejects a window whose start equals its end', () => {
            expect(
                parseError(backupWithWindows([makeWindow({ start: '09:00', end: '09:00' })])),
            ).toContain('start and end times must differ');
        });

        it('rejects a window without an id', () => {
            expect(parseError(backupWithWindows([makeWindow({ id: '' })]))).toContain(
                'missing window id',
            );
        });

        it('rejects more than 10 windows', () => {
            const windows = Array.from({ length: 11 }, (_, index) =>
                makeWindow({ id: `window-${index}` }),
            );

            expect(parseError(backupWithWindows(windows))).toContain(
                'at most 10 blocked-hours windows',
            );
        });
    });

    describe('site groups', () => {
        function makeGroup(overrides: Record<string, unknown> = {}) {
            return {
                id: 'group-1',
                name: 'Social',
                members: ['example.com'],
                dailyLimitSeconds: 600,
                weeklyLimitSeconds: null,
                enabled: true,
                ...overrides,
            };
        }

        function backupWithGroups(groups: unknown[], domains?: unknown[]) {
            return makeBackup({
                schemaVersion: 4,
                data: {
                    ...makeBackup().data,
                    ...(domains ? { domains } : {}),
                    groups,
                },
            });
        }

        it('defaults to an empty list when migrating a v3 backup', () => {
            const { groups: _groups, ...dataWithoutGroups } = makeBackup().data;
            const backup = parseOk(makeBackup({ schemaVersion: 3, data: dataWithoutGroups }));

            expect(backup.data.groups).toEqual([]);
        });

        it('accepts valid groups and drops unknown properties', () => {
            const backup = parseOk(backupWithGroups([makeGroup({ extra: 'ignored' })]));

            expect(backup.data.groups).toEqual([
                {
                    id: 'group-1',
                    name: 'Social',
                    members: ['example.com'],
                    dailyLimitSeconds: 600,
                    weeklyLimitSeconds: null,
                    enabled: true,
                },
            ]);
        });

        it.each([-1, 0, 59, 86401, 1.5])('rejects daily limit %j', (limit) => {
            expect(
                parseError(backupWithGroups([makeGroup({ dailyLimitSeconds: limit })])),
            ).toContain('limits must be');
        });

        it.each([-1, 0, 59, 604801, 1.5])('rejects weekly limit %j', (limit) => {
            expect(
                parseError(
                    backupWithGroups([
                        makeGroup({ dailyLimitSeconds: null, weeklyLimitSeconds: limit }),
                    ]),
                ),
            ).toContain('limits must be');
        });

        it('rejects a group with neither limit', () => {
            expect(
                parseError(
                    backupWithGroups([
                        makeGroup({ dailyLimitSeconds: null, weeklyLimitSeconds: null }),
                    ]),
                ),
            ).toContain('set a daily or a weekly limit');
        });

        it.each(['', '   ', 'x'.repeat(41)])('rejects the name %j', (name) => {
            expect(parseError(backupWithGroups([makeGroup({ name })]))).toContain(
                'name must be between 1 and 40 characters',
            );
        });

        it('rejects duplicate names ignoring case', () => {
            expect(
                parseError(
                    backupWithGroups([
                        makeGroup(),
                        makeGroup({ id: 'group-2', name: ' social ', members: [] }),
                    ]),
                ),
            ).toContain('a group named "social" already exists');
        });

        it('rejects duplicate membership across groups', () => {
            expect(
                parseError(
                    backupWithGroups([makeGroup(), makeGroup({ id: 'group-2', name: 'Work' })]),
                ),
            ).toContain('"example.com" is already in group "Social"');
        });

        it('rejects a member repeated inside one group', () => {
            expect(
                parseError(
                    backupWithGroups([makeGroup({ members: ['example.com', 'example.com'] })]),
                ),
            ).toContain('"example.com" is listed more than once');
        });

        it('rejects a member that is not a configured site', () => {
            expect(
                parseError(backupWithGroups([makeGroup({ members: ['unknown.com'] })])),
            ).toContain('"unknown.com" is not a configured site');
        });

        it('rejects a group whose id is missing', () => {
            expect(parseError(backupWithGroups([makeGroup({ id: '' })]))).toContain(
                'missing group id',
            );
        });

        it('rejects more than 20 groups', () => {
            const groups = Array.from({ length: 21 }, (_, index) =>
                makeGroup({ id: `group-${index}`, name: `Group ${index}`, members: [] }),
            );

            expect(parseError(backupWithGroups(groups))).toContain('at most 20 groups are allowed');
        });
    });
});

describe('summarizeBackup', () => {
    it('reports domain count, usage days and export date', () => {
        const backup = parseOk(makeBackup());

        expect(summarizeBackup(backup)).toEqual({
            domainCount: 1,
            usageDays: 1,
            exportedAt: '2026-02-01T12:00:00.000Z',
        });
    });
});

describe('buildBackup', () => {
    it('excludes runtime state and stamps the current schema version', () => {
        const storage = {
            domains: [makeDomain() as never],
            settings: makeSettings() as never,
            usage: [{ date: '2026-01-31', domains: [makeDomainUsage() as never] }],
            groups: [],
            runtimeState: { pauses: {} },
        };

        const backup = buildBackup(storage, '1.2.3', new Date('2026-03-01T00:00:00.000Z'));

        expect(backup.schemaVersion).toBe(4);
        expect(backup.exportedAt).toBe('2026-03-01T00:00:00.000Z');
        expect(backup.extensionVersion).toBe('1.2.3');
        expect('runtimeState' in backup.data).toBe(false);
    });
});

describe('mergeImportedUsage', () => {
    function usage(domain: string, date: string, timeSpentSeconds: number): DailyUsage {
        return {
            date,
            domains: [
                {
                    domain,
                    timeSpentSeconds,
                    visitCount: 1,
                    sessions: [],
                    pausedSeconds: 0,
                    pauseCount: 0,
                    limitSeconds: 1800,
                    resetTime: '04:00',
                    notifications: {},
                    blocked: false,
                    blockedAt: null,
                } satisfies DomainUsage,
            ],
        };
    }

    it('keeps the current period and lets imported data replace other days', () => {
        const current = [usage('example.com', '2026-01-31', 900)];
        const imported = [
            usage('example.com', '2026-01-30', 111),
            usage('example.com', '2026-01-31', 10),
        ];

        const merged = mergeImportedUsage(current, imported, { 'example.com': '2026-01-31' });

        expect(merged).toEqual([
            usage('example.com', '2026-01-30', 111),
            usage('example.com', '2026-01-31', 900),
        ]);
    });

    it('keeps the current period even when the import omits that day', () => {
        const current = [usage('example.com', '2026-01-31', 900)];
        const imported = [usage('example.com', '2026-01-20', 42)];

        const merged = mergeImportedUsage(current, imported, { 'example.com': '2026-01-31' });

        expect(merged.map((day) => day.date)).toEqual(['2026-01-20', '2026-01-31']);
        expect(merged[1].domains[0].timeSpentSeconds).toBe(900);
    });

    it('does not protect current days of other domains', () => {
        const current = [usage('example.com', '2026-01-31', 900)];
        const imported = [usage('example.com', '2026-01-31', 10)];

        const merged = mergeImportedUsage(current, imported, { 'other.com': '2026-01-31' });

        expect(merged[0].domains[0].timeSpentSeconds).toBe(10);
    });

    it('drops current history that the import does not contain', () => {
        const current = [
            usage('example.com', '2026-01-01', 100),
            usage('example.com', '2026-01-31', 900),
        ];
        const imported = [usage('example.com', '2026-01-15', 50)];

        const merged = mergeImportedUsage(current, imported, { 'example.com': '2026-01-31' });

        expect(merged.map((day) => day.date)).toEqual(['2026-01-15', '2026-01-31']);
    });

    it('sorts by date and keeps only the newest MAX_USAGE_DAYS days', () => {
        const imported: DailyUsage[] = [];
        for (let i = 0; i < MAX_USAGE_DAYS + 5; i += 1) {
            const day = String(i + 1).padStart(2, '0');
            imported.push(usage('example.com', `2026-01-${day}`, i));
        }
        imported.reverse();

        const merged = mergeImportedUsage([], imported, {});

        expect(merged).toHaveLength(MAX_USAGE_DAYS);
        expect(merged[0].date).toBe('2026-01-06');
        expect(merged[merged.length - 1].date).toBe(`2026-01-${MAX_USAGE_DAYS + 5}`);
    });

    it('does not mutate its inputs', () => {
        const current = [usage('example.com', '2026-01-31', 900)];
        const imported = [usage('example.com', '2026-01-31', 10)];
        const currentBefore = structuredClone(current);
        const importedBefore = structuredClone(imported);

        mergeImportedUsage(current, imported, { 'example.com': '2026-01-31' });

        expect(current).toEqual(currentBefore);
        expect(imported).toEqual(importedBefore);
    });
});
