import { describe, expect, it } from 'vitest';
import { evaluate } from '$core/evaluate';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeRuntime,
    makeSession,
} from '../test/factories';
import { currentSite, exemptionView, focusView, progressFraction, ruleSummaries } from './view';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

describe('currentSite', () => {
    it('yields one rule card per match, most specific first', () => {
        const broad = makeRule({ id: 'broad', name: 'Example', patterns: ['example.com'] });
        const narrow = makeRule({
            id: 'narrow',
            name: 'Shorts',
            patterns: ['example.com/shorts'],
        });
        const config = makeConfig([broad, narrow]);

        const site = currentSite(config, {
            id: 4,
            url: 'https://example.com/shorts/abc',
        });

        expect(site).toEqual({
            tabId: 4,
            url: 'https://example.com/shorts/abc',
            rules: [
                { ruleId: 'narrow', ruleName: 'Shorts', pattern: 'example.com/shorts' },
                { ruleId: 'broad', ruleName: 'Example', pattern: 'example.com' },
            ],
        });
    });

    it('returns no rules when nothing matches or the tab has no URL', () => {
        const config = makeConfig([makeRule()]);

        expect(currentSite(config, { id: 1, url: 'https://other.test/' }).rules).toEqual([]);
        expect(currentSite(config, { id: 2 }).rules).toEqual([]);
        expect(currentSite(config, null)).toEqual({ tabId: null, url: null, rules: [] });
    });
});

describe('exemptionView', () => {
    const config = makeConfig([makeRule()]);
    const evaluation = evaluate({
        config,
        days: [],
        runtime: makeRuntime(),
        now: NOW,
    });

    it('is none without an exemption', () => {
        expect(exemptionView(makeRuntime(), evaluation, 1, NOW)).toEqual({ kind: 'none' });
    });

    it('reports an exemption that belongs to another tab', () => {
        const runtime = makeRuntime({
            exemption: {
                tabId: 9,
                url: 'https://example.com/',
                startsAt: NOW + 5_000,
                countingSince: null,
            },
        });

        expect(exemptionView(runtime, evaluation, 1, NOW)).toEqual({
            kind: 'other',
            tabId: 9,
            url: 'https://example.com/',
        });
    });

    it('counts down while pending and reports the allowance while active', () => {
        const pending = makeRuntime({
            exemption: {
                tabId: 1,
                url: 'https://example.com/',
                startsAt: NOW + 6_500,
                countingSince: null,
            },
        });
        expect(exemptionView(pending, evaluation, 1, NOW)).toEqual({
            kind: 'pending',
            startsInSeconds: 7,
        });

        const active = makeRuntime({
            exemption: {
                tabId: 1,
                url: 'https://example.com/',
                startsAt: NOW - 1_000,
                countingSince: NOW - 1_000,
            },
        });
        const activeEvaluation = evaluate({
            config,
            days: [],
            runtime: active,
            now: NOW,
        });
        expect(exemptionView(active, activeEvaluation, 1, NOW)).toEqual({
            kind: 'active',
            allowanceLeftSeconds: activeEvaluation.exemptLeftSeconds,
        });
    });
});

describe('ruleSummaries', () => {
    it('marks blocked rules, keeps enabled ones and sorts busiest first', () => {
        const a = makeRule({ id: 'a', name: 'Alpha' });
        const b = makeRule({ id: 'b', name: 'Beta' });
        const disabled = makeRule({ id: 'c', name: 'Gamma', enabled: false });
        const config = makeConfig([a, b, disabled]);
        const start = at(2026, 1, 16, 9, 0);
        const evaluation = evaluate({
            config,
            days: [
                makeDay(TODAY, {
                    rules: [makeRuleDay('a'), makeRuleDay('b'), makeRuleDay('c')],
                    sessions: [
                        makeSession('a', start, start + 100_000),
                        makeSession('b', start, start + 600_000),
                        makeSession('c', start, start + 50_000),
                    ],
                }),
            ],
            runtime: makeRuntime(),
            now: NOW,
        });

        const rows = ruleSummaries(config, evaluation);

        expect(rows.map((row) => row.id)).toEqual(['b', 'a']);
        expect(rows[0]?.blocked).toBe(true);
        expect(rows[0]?.fraction).toBe(1);
        expect(rows[1]?.remainingSeconds).toBe(500);
    });
});

describe('progressFraction', () => {
    it('clamps to 0..1 and treats a zero budget as full', () => {
        expect(progressFraction(0, 600)).toBe(0);
        expect(progressFraction(300, 600)).toBe(0.5);
        expect(progressFraction(900, 600)).toBe(1);
        expect(progressFraction(1, 0)).toBe(1);
        expect(progressFraction(0, 0)).toBe(0);
    });
});

describe('focusView', () => {
    it('reports the remaining seconds only while active', () => {
        expect(focusView(null, NOW)).toEqual({ active: false, remainingSeconds: 0 });
        expect(focusView({ startedAt: NOW, endsAt: NOW - 1 }, NOW).active).toBe(false);
        expect(focusView({ startedAt: NOW, endsAt: NOW + 61_000 }, NOW)).toEqual({
            active: true,
            remainingSeconds: 61,
        });
    });
});
