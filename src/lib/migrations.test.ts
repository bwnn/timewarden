import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS, migrateData } from './migrations';

describe('migrateData', () => {
    it('returns data unchanged when it is already at the current version', () => {
        const data = { domains: [] };
        const result = migrateData(data, CURRENT_SCHEMA_VERSION);

        expect(result.version).toBe(CURRENT_SCHEMA_VERSION);
        expect(result.data).toBe(data);
    });

    it('treats unversioned data as version 1 and applies the first migration', () => {
        const data = { domains: [], usage: [] };
        const result = migrateData(data, 1);

        expect(result).toEqual({
            data: { domains: [], usage: [] },
            version: CURRENT_SCHEMA_VERSION,
        });
    });

    it('applies a fake two-step migration table in order', () => {
        const migrations = {
            0: (data: unknown) => ({ ...(data as object), stepOne: true }),
            1: (data: unknown) => ({ ...(data as object), stepTwo: true }),
        };

        const result = migrateData({ original: true }, 0, migrations, 2);

        expect(result).toEqual({
            data: { original: true, stepOne: true, stepTwo: true },
            version: 2,
        });
    });

    it('feeds each step the output of the previous step', () => {
        const seen: unknown[] = [];
        const migrations = {
            0: (data: unknown) => {
                seen.push(data);
                return 42;
            },
            1: (data: unknown) => {
                seen.push(data);
                return 'done';
            },
        };

        const result = migrateData('start', 0, migrations, 2);

        expect(seen).toEqual(['start', 42]);
        expect(result).toEqual({ data: 'done', version: 2 });
    });

    it('starts from the requested version, skipping earlier steps', () => {
        const migrations = {
            0: () => {
                throw new Error('step 0 must not run');
            },
            1: (data: unknown) => ({ ...(data as object), upgraded: true }),
        };

        const result = migrateData({}, 1, migrations, 2);

        expect(result).toEqual({ data: { upgraded: true }, version: 2 });
    });

    it('throws when a migration step is missing', () => {
        expect(() => migrateData({}, 0, {}, 1)).toThrow(
            'No storage migration is defined from schema version 0 to 1.',
        );
    });

    it('throws when the data version is newer than this build supports', () => {
        expect(() => migrateData({}, CURRENT_SCHEMA_VERSION + 1)).toThrow(
            `Cannot migrate storage data from schema version ${CURRENT_SCHEMA_VERSION + 1}`,
        );
    });
});

describe('migration 1 -> 2', () => {
    const step = MIGRATIONS[1];

    it('adds pause-friction defaults to every domain and usage entry', () => {
        const data = {
            domains: [
                { domain: 'example.com', pauseAllowanceSeconds: 300 },
                { domain: 'other.com', pauseAllowanceSeconds: 60 },
            ],
            usage: [
                {
                    date: '2026-01-15',
                    domains: [{ domain: 'example.com' }, { domain: 'other.com' }],
                },
            ],
        };

        const migrated = step(data) as typeof data;

        expect(migrated.domains).toEqual([
            {
                domain: 'example.com',
                pauseAllowanceSeconds: 300,
                pauseDelaySeconds: 0,
                maxPausesPerPeriod: 0,
            },
            {
                domain: 'other.com',
                pauseAllowanceSeconds: 60,
                pauseDelaySeconds: 0,
                maxPausesPerPeriod: 0,
            },
        ]);
        expect(migrated.usage[0].domains).toEqual([
            { domain: 'example.com', pauseCount: 0 },
            { domain: 'other.com', pauseCount: 0 },
        ]);
    });

    it('does not overwrite values that are already present', () => {
        const data = {
            domains: [{ domain: 'example.com', pauseDelaySeconds: 30, maxPausesPerPeriod: 4 }],
            usage: [{ date: '2026-01-15', domains: [{ domain: 'example.com', pauseCount: 2 }] }],
        };

        const migrated = step(data) as typeof data;

        expect(migrated.domains[0].pauseDelaySeconds).toBe(30);
        expect(migrated.domains[0].maxPausesPerPeriod).toBe(4);
        expect(migrated.usage[0].domains[0].pauseCount).toBe(2);
    });

    it('leaves non-object entries untouched', () => {
        const data = {
            domains: [null, 'nope', 42, { domain: 'example.com' }],
            usage: [
                null,
                { date: '2026-01-15', domains: [undefined, 'nope', 7, { domain: 'example.com' }] },
            ],
        };

        const migrated = step(data) as {
            domains: unknown[];
            usage: Array<{ domains: unknown[] }>;
        };

        expect(migrated.domains.slice(0, 3)).toEqual([null, 'nope', 42]);
        expect(migrated.domains[3]).toMatchObject({ pauseDelaySeconds: 0, maxPausesPerPeriod: 0 });
        expect(migrated.usage[0]).toBeNull();
        expect(migrated.usage[1].domains.slice(0, 3)).toEqual([undefined, 'nope', 7]);
        expect(migrated.usage[1].domains[3]).toMatchObject({ pauseCount: 0 });
    });

    it('is idempotent', () => {
        const data = {
            domains: [{ domain: 'example.com' }],
            usage: [{ date: '2026-01-15', domains: [{ domain: 'example.com' }] }],
        };

        const once = step(data);
        const twice = step(once);

        expect(twice).toEqual(once);
    });

    it('returns non-object input unchanged', () => {
        expect(step('not storage')).toBe('not storage');
        expect(step(null)).toBeNull();
    });
});

describe('migration 2 -> 3', () => {
    const step = MIGRATIONS[2];

    it('adds an empty blocked-hours list to every domain', () => {
        const data = {
            domains: [
                { domain: 'example.com', dailyLimitSeconds: 3600 },
                { domain: 'other.com', dailyLimitSeconds: 60 },
            ],
        };

        const migrated = step(data) as typeof data;

        expect(migrated.domains).toEqual([
            { domain: 'example.com', dailyLimitSeconds: 3600, blockSchedules: [] },
            { domain: 'other.com', dailyLimitSeconds: 60, blockSchedules: [] },
        ]);
    });

    it('does not overwrite an existing window list', () => {
        const windows = [{ id: 'w1', days: ['1'], start: '09:00', end: '17:00' }];
        const data = { domains: [{ domain: 'example.com', blockSchedules: windows }] };

        const migrated = step(data) as typeof data;

        expect(migrated.domains[0].blockSchedules).toEqual(windows);
    });

    it('leaves non-object entries untouched', () => {
        const data = { domains: [null, 'nope', 42, { domain: 'example.com' }] };

        const migrated = step(data) as { domains: unknown[] };

        expect(migrated.domains.slice(0, 3)).toEqual([null, 'nope', 42]);
        expect(migrated.domains[3]).toMatchObject({ blockSchedules: [] });
    });

    it('is idempotent', () => {
        const data = { domains: [{ domain: 'example.com' }] };

        const once = step(data);
        const twice = step(once);

        expect(twice).toEqual(once);
    });

    it('returns non-object input unchanged', () => {
        expect(step('not storage')).toBe('not storage');
        expect(step(null)).toBeNull();
    });
});
