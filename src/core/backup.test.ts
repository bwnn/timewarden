import { describe, expect, it } from 'vitest';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeSession,
    makeSettings,
    makeVisit,
} from '../test/factories';
import { backupToJson, buildBackup, parseBackup, summarizeBackup } from './backup';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

function sampleHistory() {
    return [
        makeDay('2026-01-15', {
            rules: [makeRuleDay('rule-1', { notified: ['daily:timeLeft:300'] })],
            sessions: [makeSession('rule-1', NOW - 3_600_000, NOW - 3_500_000)],
            visits: [
                makeVisit({
                    at: NOW - 3_000_000,
                    url: 'https://example.com/watch?x=1#top',
                    ruleIds: ['rule-1'],
                }),
            ],
        }),
        makeDay(TODAY, {
            rules: [makeRuleDay('rule-1')],
            sessions: [makeSession('rule-1', NOW - 120_000, NOW)],
            visits: [
                makeVisit({
                    at: NOW - 60_000,
                    ruleIds: ['rule-1'],
                    blocked: { ruleId: 'rule-1', reason: 'dailyLimit' },
                }),
            ],
            exemptSeconds: 30,
        }),
    ];
}

describe('buildBackup / parseBackup', () => {
    it('round-trips config and history', () => {
        const config = makeConfig([makeRule()]);
        const backup = buildBackup(config, sampleHistory(), NOW);

        expect(backup.exportedAt).toBe(new Date(NOW).toISOString());
        expect(backup.rules).toEqual(config.rules);
        expect(backup.settings).toEqual(config.settings);

        const parsed = parseBackup(backupToJson(backup));
        expect(parsed).toEqual({ ok: true, backup });
    });

    it('writes compact JSON', () => {
        const json = backupToJson(buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW));
        expect(json).not.toContain('\n');
        expect(json).not.toContain('  ');
    });

    it('omits history when it is not exported', () => {
        const backup = buildBackup(makeConfig([makeRule()]), null, NOW);
        expect(backup.history).toBeUndefined();

        const parsed = parseBackup(backupToJson(backup));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.backup.history).toBeUndefined();
    });

    it('summarizes the number of rules and days', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        expect(summarizeBackup(backup)).toEqual({
            ruleCount: 1,
            dayCount: 2,
            exportedAt: new Date(NOW).toISOString(),
        });
    });

    it('sorts imported history by date', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as { history: unknown[] };
        raw.history.reverse();

        const parsed = parseBackup(JSON.stringify(raw));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
            expect(parsed.backup.history?.map((day) => day.date)).toEqual(['2026-01-15', TODAY]);
        }
    });

    it('rejects invalid JSON', () => {
        const result = parseBackup('{not json');
        expect(result).toEqual({ ok: false, error: 'This file is not valid JSON.' });
    });

    it('rejects things that are not a backup', () => {
        expect(parseBackup('null')).toEqual({
            ok: false,
            error: 'This file is not a TimeWarden backup.',
        });
        expect(parseBackup(JSON.stringify({ exportedAt: new Date(NOW).toISOString() }))).toEqual({
            ok: false,
            error: 'This file is not a TimeWarden backup.',
        });
    });

    it('rejects an invalid config', () => {
        const invalid = {
            exportedAt: new Date(NOW).toISOString(),
            rules: [makeRule({ name: '' })],
            settings: makeSettings(),
        };
        const result = parseBackup(JSON.stringify(invalid));

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toContain('backup config is invalid');
            expect(result.error).toContain('name');
        }
    });

    it('rejects an invalid history date', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<Record<string, unknown>>;
        };
        raw.history[0].date = 'not-a-date';

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('history.0.date');
    });

    it('rejects duplicate history dates', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<Record<string, unknown>>;
        };
        raw.history[1].date = raw.history[0].date;

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('listed twice');
    });

    it('rejects a visit with an unknown block reason', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<{ visits: Array<{ blocked?: { reason: string } }> }>;
        };
        (raw.history[1]?.visits[0]?.blocked as { reason: string }).reason = 'nonsense';

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('history.1.visits.0.blocked.reason');
    });

    it('rejects a visit with a non-string URL', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<{ visits: Array<Record<string, unknown>> }>;
        };
        const visit = raw.history[0]?.visits[0];
        if (!visit) throw new Error('expected a visit in the sample backup');
        visit.url = 42;

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('history.0.visits.0.url');
    });

    it('requires a visits list in every day', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<Record<string, unknown>>;
        };
        const day = raw.history[0];
        if (!day) throw new Error('expected a day in the sample backup');
        delete day.visits;

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('history.0.visits must be a list');
    });

    it('rejects a session that ends before it starts', () => {
        const backup = buildBackup(makeConfig([makeRule()]), sampleHistory(), NOW);
        const raw = JSON.parse(backupToJson(backup)) as {
            history: Array<{ sessions: Array<Record<string, unknown>> }>;
        };
        raw.history[0].sessions[0].end = raw.history[0].sessions[0].start;

        const result = parseBackup(JSON.stringify(raw));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('must be after start');
    });
});
