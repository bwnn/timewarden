import { describe, expect, it } from 'vitest';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeSettings } from '../test/factories';
import {
    BACKUP_FORMAT,
    BACKUP_VERSION,
    backupToJson,
    buildBackup,
    parseBackup,
    summarizeBackup,
} from './backup';

const NOW = at(2026, 1, 16, 10, 0);

function sampleDays() {
    return [
        makeDay('2026-01-16', {
            'rule-1': makeRuleDay(120, {
                bySite: { 'example.com': 120 },
                visits: 2,
                notified: ['daily:left'],
                blocks: 1,
                firstBlockedAt: NOW,
                sessions: 1,
                longestSessionSeconds: 120,
                secondsByHour: [
                    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                ],
                sessionsByHour: [
                    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                ],
            }),
        }),
    ];
}

describe('buildBackup / parseBackup', () => {
    it('round-trips config and days', () => {
        const config = makeConfig([makeRule()]);
        const backup = buildBackup(config, sampleDays(), NOW);

        expect(backup.format).toBe(BACKUP_FORMAT);
        expect(backup.version).toBe(BACKUP_VERSION);
        expect(backup.exportedAt).toBe(new Date(NOW).toISOString());

        const parsed = parseBackup(backupToJson(backup));
        expect(parsed).toEqual({ ok: true, backup });
    });

    it('omits days when they are not exported', () => {
        const backup = buildBackup(makeConfig([makeRule()]), null, NOW);
        expect(backup.days).toBeUndefined();

        const parsed = parseBackup(backupToJson(backup));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.backup.days).toBeUndefined();
    });

    it('summarizes the number of rules and days', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleDays(), NOW);
        expect(summarizeBackup(backup)).toEqual({
            ruleCount: 1,
            dayCount: 1,
            exportedAt: new Date(NOW).toISOString(),
        });
    });

    it('rejects invalid JSON', () => {
        const result = parseBackup('{not json');
        expect(result).toEqual({ ok: false, error: 'This file is not valid JSON.' });
    });

    it('rejects the wrong format marker', () => {
        const result = parseBackup(
            JSON.stringify({ format: 'other', version: 2, exportedAt: '', config: {} }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('not a TimeWarden backup');
    });

    it('rejects an older version with a readable message', () => {
        const result = parseBackup(
            JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: '', config: {} }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toContain('format version 1');
            expect(result.error).toContain('not supported');
        }
    });

    it('rejects a newer version with a readable message', () => {
        const result = parseBackup(
            JSON.stringify({ format: BACKUP_FORMAT, version: 3, exportedAt: '', config: {} }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('newer than this build supports');
    });

    it('rejects an invalid config', () => {
        const invalid = {
            format: BACKUP_FORMAT,
            version: 2,
            exportedAt: new Date(NOW).toISOString(),
            config: { rules: [makeRule({ name: '' })], settings: makeSettings() },
        };
        const result = parseBackup(JSON.stringify(invalid));

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toContain('backup config is invalid');
            expect(result.error).toContain('name');
        }
    });

    it('rejects an invalid day entry', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleDays(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            days: Array<Record<string, unknown>>;
        };
        raw.days[0].date = 'not-a-date';

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('days.0.date');
    });

    it('rejects a malformed hour array', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleDays(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            days: Array<{ rules: Record<string, { secondsByHour: number[] }> }>;
        };
        raw.days[0].rules['rule-1'].secondsByHour = [1, 2, 3];

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('secondsByHour must be 24 numbers');
    });

    it('requires the format version', () => {
        const result = parseBackup(
            JSON.stringify({
                format: BACKUP_FORMAT,
                exportedAt: new Date(NOW).toISOString(),
                config: makeConfig([]),
            }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('missing its format version');
    });
});
