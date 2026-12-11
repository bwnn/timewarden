import { describe, expect, it } from 'vitest';
import { evaluate } from '$core/evaluate';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { AVAILABLE_COPY, BLOCK_COPY } from '../ui/block';
import { blockedView, parseBlockedQuery, ruleDayStats, safeHttpUrl } from './view';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

function evaluationFor(config = makeConfig([makeRule()]), seconds = 600) {
    return evaluate({
        config,
        days: [makeDay(TODAY, { 'rule-1': makeRuleDay(seconds) })],
        runtime: makeRuntime(),
        now: NOW,
    });
}

describe('parseBlockedQuery', () => {
    it('reads the rule and keeps only http(s) original URLs', () => {
        expect(
            parseBlockedQuery('?rule=abc&url=https%3A%2F%2Fexample.com%2Fwatch%3Fx%3D1%23frag'),
        ).toEqual({
            ruleId: 'abc',
            originalUrl: 'https://example.com/watch?x=1#frag',
        });
    });

    it('drops missing and non-http values', () => {
        expect(parseBlockedQuery('')).toEqual({ ruleId: null, originalUrl: null });
        expect(parseBlockedQuery('?rule=&url=javascript%3Aalert(1)')).toEqual({
            ruleId: null,
            originalUrl: null,
        });
        expect(safeHttpUrl('moz-extension://fake/blocked.html')).toBeNull();
    });
});

describe('blockedView', () => {
    it('uses the reason table while the rule is blocked', () => {
        const view = blockedView(makeConfig([makeRule()]), evaluationFor(), 'rule-1');

        expect(view.kind).toBe('blocked');
        expect(view.ruleName).toBe('Example');
        expect(view.copy).toEqual(BLOCK_COPY.limit);
        expect(view.until).toBe(at(2026, 1, 17, 0, 0));
    });

    it('switches to available again when the block lifts', () => {
        const view = blockedView(makeConfig([makeRule()]), evaluationFor(undefined, 0), 'rule-1');

        expect(view.kind).toBe('available');
        expect(view.copy).toEqual(AVAILABLE_COPY);
        expect(view.reason).toBeNull();
    });

    it('falls back to the generic copy for an unknown rule id', () => {
        const view = blockedView(makeConfig([makeRule()]), evaluationFor(), 'missing');

        expect(view.kind).toBe('unknown');
        expect(view.ruleName).toBeNull();
        expect(view.copy.heading).toBe('This page is blocked');
    });
});

describe('ruleDayStats', () => {
    it('uses the evaluated today total for a known rule', () => {
        const stats = ruleDayStats(
            [makeDay(TODAY, { 'rule-1': makeRuleDay(590, { visits: 3, sessions: 2 }) })],
            TODAY,
            600,
            'rule-1',
        );

        expect(stats).toEqual({ usedSeconds: 600, visits: 3, sessions: 2 });
    });

    it('falls back to stored seconds and zero counters without an entry', () => {
        expect(ruleDayStats([], TODAY, null, 'rule-1')).toEqual({
            usedSeconds: 0,
            visits: 0,
            sessions: 0,
        });
    });
});
