import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '$lib/migrations';

type StorageData = Record<string, unknown>;

const storageData: StorageData = {};
let setCalls = 0;

const fakeStorage = {
    async get(keys?: string | string[] | null): Promise<StorageData> {
        const result: StorageData = {};
        const requested = keys == null ? Object.keys(storageData) : keys;
        for (const key of requested) {
            if (key in storageData) result[key] = structuredClone(storageData[key]);
        }
        return result;
    },
    async set(items: StorageData): Promise<void> {
        setCalls += 1;
        for (const [key, value] of Object.entries(items)) {
            storageData[key] = structuredClone(value);
        }
    },
};

(globalThis as unknown as { browser: unknown }).browser = {
    storage: { local: fakeStorage },
};

const { runStorageMigrations, SCHEMA_VERSION_KEY } = await import('./storage-manager');

beforeEach(() => {
    for (const key of Object.keys(storageData)) delete storageData[key];
    setCalls = 0;
    delete MIGRATIONS[0];
});

afterEach(() => {
    delete MIGRATIONS[0];
});

describe('runStorageMigrations', () => {
    it('stamps the current schema version on unversioned data and adds defaults', async () => {
        storageData.domains = [{ domain: 'example.com' }];
        storageData.settings = { resetTime: '00:00' };

        await runStorageMigrations();

        expect(storageData[SCHEMA_VERSION_KEY]).toBe(4);
        expect(storageData.domains).toEqual([
            {
                domain: 'example.com',
                pauseDelaySeconds: 0,
                maxPausesPerPeriod: 0,
                blockSchedules: [],
                weeklyLimitSeconds: null,
            },
        ]);
        expect(storageData.groups).toEqual([]);
        expect((storageData.settings as { weekStartDay?: string }).weekStartDay).toBe('1');
        expect(setCalls).toBe(1);
    });

    it('does not write when the stored version is already current', async () => {
        storageData[SCHEMA_VERSION_KEY] = 4;
        storageData.domains = [];

        await runStorageMigrations();

        expect(setCalls).toBe(0);
    });

    it('applies an older migration and writes the new version back', async () => {
        storageData[SCHEMA_VERSION_KEY] = 0;
        storageData.domains = [];
        MIGRATIONS[0] = (raw) => ({
            ...(raw as StorageData),
            migrated: true,
            [SCHEMA_VERSION_KEY]: 0,
        });

        await runStorageMigrations();

        expect(storageData[SCHEMA_VERSION_KEY]).toBe(4);
        expect(storageData.migrated).toBe(true);
        expect(setCalls).toBe(1);
    });

    it('rejects data from a newer schema version', async () => {
        storageData[SCHEMA_VERSION_KEY] = 99;

        await expect(runStorageMigrations()).rejects.toThrow(
            'Cannot migrate storage data from schema version 99',
        );
        expect(storageData[SCHEMA_VERSION_KEY]).toBe(99);
    });
});
