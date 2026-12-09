import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateData } from './migrations';

describe('migrateData', () => {
    it('returns data unchanged when it is already at the current version', () => {
        const data = { domains: [] };
        const result = migrateData(data, CURRENT_SCHEMA_VERSION);

        expect(result.version).toBe(CURRENT_SCHEMA_VERSION);
        expect(result.data).toBe(data);
    });

    it('treats unversioned data as version 1 (no steps run)', () => {
        const data = { domains: [], usage: [] };
        const result = migrateData(data, 1);

        expect(result).toEqual({ data, version: 1 });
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
