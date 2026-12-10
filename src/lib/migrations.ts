/**
 * Storage schema versioning.
 *
 * `src/background/storage-manager.ts` keeps the schema version in the
 * top-level `schemaVersion` storage.local key. Data written before versioning
 * existed has no key and is treated as version 1 (the current shape).
 *
 * Each entry in `MIGRATIONS` upgrades data from version N to version N + 1.
 * Steps are pure: they receive the full raw storage object and return the
 * upgraded copy. Future schema changes add entries here.
 */

/** Schema version written by this build. */
export const CURRENT_SCHEMA_VERSION = 4;

/** Upgrade a raw storage object from one version to the next. */
export type MigrationStep = (data: unknown) => unknown;

/** Map of "version N" -> step that upgrades data to version N + 1. */
export type MigrationTable = Record<number, MigrationStep>;

/** Registered migrations, keyed by the version they upgrade from. */
export const MIGRATIONS: MigrationTable = {
    /**
     * Version 1 -> 2: add the optional pause-friction controls.
     *
     * Defaults are placed before the existing properties so values already
     * present win; non-object entries are passed through untouched.
     */
    1: (data) => {
        if (!isRecord(data)) return data;

        const migrated: Record<string, unknown> = { ...data };

        if (Array.isArray(data.domains)) {
            migrated.domains = data.domains.map((domain) => {
                if (!isRecord(domain)) return domain;
                return {
                    pauseDelaySeconds: 0,
                    maxPausesPerPeriod: 0,
                    ...domain,
                };
            });
        }

        if (Array.isArray(data.usage)) {
            migrated.usage = data.usage.map((day) => {
                if (!isRecord(day) || !Array.isArray(day.domains)) return day;
                return {
                    ...day,
                    domains: day.domains.map((usage) => {
                        if (!isRecord(usage)) return usage;
                        return { pauseCount: 0, ...usage };
                    }),
                };
            });
        }

        return migrated;
    },

    /**
     * Version 2 -> 3: add an empty blocked-hours list to every site.
     *
     * The default is placed before the existing properties so a window list
     * already present wins, which makes the step idempotent. Non-object
     * entries are passed through untouched.
     */
    2: (data) => {
        if (!isRecord(data)) return data;

        const migrated: Record<string, unknown> = { ...data };

        if (Array.isArray(data.domains)) {
            migrated.domains = data.domains.map((domain) => {
                if (!isRecord(domain)) return domain;
                return {
                    blockSchedules: [],
                    ...domain,
                };
            });
        }

        return migrated;
    },

    /**
     * Version 3 -> 4: add shared site groups, per-site weekly limits and the
     * global week start day.
     *
     * Defaults are placed before existing values so data that already carries
     * them wins, which makes the step idempotent. Non-object entries are passed
     * through untouched.
     */
    3: (data) => {
        if (!isRecord(data)) return data;

        const migrated: Record<string, unknown> = { groups: [], ...data };

        if (Array.isArray(data.domains)) {
            migrated.domains = data.domains.map((domain) => {
                if (!isRecord(domain)) return domain;
                return {
                    weeklyLimitSeconds: null,
                    ...domain,
                };
            });
        }

        if (isRecord(data.settings)) {
            migrated.settings = {
                weekStartDay: '1',
                ...data.settings,
            };
        }

        return migrated;
    },
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Apply migrations in order until `targetVersion` (current version by
 * default) is reached.
 *
 * @param raw Data at `fromVersion`. No version key means version 1, today's
 *   shape, so callers should pass 1 for unversioned data.
 * @throws When `fromVersion` is newer than this build, or a step is missing.
 */
export function migrateData(
    raw: unknown,
    fromVersion: number,
    migrations: MigrationTable = MIGRATIONS,
    targetVersion: number = CURRENT_SCHEMA_VERSION,
): { data: unknown; version: number } {
    if (fromVersion > targetVersion) {
        throw new Error(
            `Cannot migrate storage data from schema version ${fromVersion}: ` +
                `the newest version this build supports is ${targetVersion}.`,
        );
    }

    let data = raw;
    let version = fromVersion;

    while (version < targetVersion) {
        const step = migrations[version];
        if (!step) {
            throw new Error(
                `No storage migration is defined from schema version ${version} to ${version + 1}.`,
            );
        }
        data = step(data);
        version += 1;
    }

    return { data, version };
}
