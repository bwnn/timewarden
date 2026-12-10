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
export const CURRENT_SCHEMA_VERSION = 1;

/** Upgrade a raw storage object from one version to the next. */
export type MigrationStep = (data: unknown) => unknown;

/** Map of "version N" -> step that upgrades data to version N + 1. */
export type MigrationTable = Record<number, MigrationStep>;

/** Registered migrations. Empty until the storage shape changes. */
export const MIGRATIONS: MigrationTable = {};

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
