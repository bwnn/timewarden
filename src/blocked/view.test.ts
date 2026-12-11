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
    makeVisit,
} from '../test/factories';
import { AVAILABLE_COPY, BLOCK_COPY } from '../ui/block';
import { blockedView, parseBlockedQuery, ruleDayStats, safeHttpUrl } from './view';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';
const START = at(2026, 1, 16, 9, 0);

function evaluationFor(config = makeConfig([makeRule()]), seconds = 600) {
    return evaluate({
        config,
        days: [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions:
                    seconds > 0 ? [makeSession('rule-1', START, START + seconds * 1_000)] : [],
            }),
        ],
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
        expect(view.copy).toEqual(BLOCK_COPY.dailyLimit);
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
    it('uses the evaluated today total and counts session runs', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [
                    makeSession('rule-1', START, START + 300_000),
                    makeSession('rule-1', START + 300_000, START + 590_000),
                ],
                visits: [
                    makeVisit({ at: START, ruleIds: ['rule-1'] }),
                    makeVisit({ at: START + 1, ruleIds: ['rule-1'] }),
                    makeVisit({ at: START + 2, ruleIds: ['rule-1'] }),
                    makeVisit({
                        at: START + 3,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'dailyLimit' },
                    }),
                ],
            }),
        ];
        const evaluation = evaluate({
            config: makeConfig([makeRule()]),
            days,
            runtime: makeRuntime(),
            now: NOW,
        });

        const stats = ruleDayStats(days, evaluation, makeRuntime(), 'rule-1');

        expect(stats).toEqual({ usedSeconds: 590, visits: 3, blocked: 1, sessions: 1 });
    });

    it('counts an open stretch as one more run unless it is contiguous', () => {
        const config = makeConfig([makeRule()]);
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [makeSession('rule-1', START, START + 100_000)],
            }),
        ];
        const gap = makeRuntime({
            open: [
                {
                    ruleId: 'rule-1',
                    site: 'example.com',
                    reason: 'audible',
                    start: START + 300_000,
                    lastSeen: NOW,
                },
            ],
        });
        const gapEvaluation = evaluate({ config, days, runtime: gap, now: NOW });
        expect(ruleDayStats(days, gapEvaluation, gap, 'rule-1').sessions).toBe(2);

        const contiguous = makeRuntime({
            open: [
                {
                    ruleId: 'rule-1',
                    site: 'example.com',
                    reason: 'audible',
                    start: START + 100_000,
                    lastSeen: NOW,
                },
            ],
        });
        const contiguousEvaluation = evaluate({ config, days, runtime: contiguous, now: NOW });
        expect(ruleDayStats(days, contiguousEvaluation, contiguous, 'rule-1').sessions).toBe(1);
    });

    it('falls back to stored sessions when the rule has no evaluation', () => {
        const days = [
            makeDay(TODAY, {
                sessions: [makeSession('gone', START, START + 60_000)],
            }),
        ];
        const evaluation = evaluate({
            config: makeConfig([]),
            days,
            runtime: makeRuntime(),
            now: NOW,
        });

        expect(ruleDayStats(days, evaluation, makeRuntime(), 'gone')).toEqual({
            usedSeconds: 60,
            visits: 0,
            blocked: 0,
            sessions: 1,
        });
        expect(ruleDayStats([], evaluation, makeRuntime(), 'rule-1')).toEqual({
            usedSeconds: 0,
            visits: 0,
            blocked: 0,
            sessions: 0,
        });
    });
});
