import { describe, expect, it } from 'vitest';
import { makeRule } from '../test/factories';
import { testUrl } from './url-test';

describe('testUrl', () => {
    it('treats empty and whitespace-only input as empty', () => {
        expect(testUrl('', [])).toEqual({ kind: 'empty' });
        expect(testUrl('   \t\n', [makeRule()])).toEqual({ kind: 'empty' });
    });

    it('assumes https for scheme-less input', () => {
        const result = testUrl('youtube.com/shorts/abc', [makeRule()]);

        expect(result).toEqual({
            kind: 'ok',
            url: 'https://youtube.com/shorts/abc',
            hostname: 'youtube.com',
            matches: [],
        });
    });

    it('rejects other schemes and unparseable input', () => {
        expect(testUrl('ftp://example.com/file', [makeRule()])).toEqual({ kind: 'invalid' });
        expect(testUrl('not a url', [makeRule()])).toEqual({ kind: 'invalid' });
        expect(testUrl('https://', [makeRule()])).toEqual({ kind: 'invalid' });
    });

    it('lists every rule a URL matches, with its patterns', () => {
        const general = makeRule({
            id: 'general',
            name: 'YouTube',
            patterns: ['youtube.com'],
        });
        const shorts = makeRule({
            id: 'shorts',
            name: 'Shorts',
            patterns: ['youtube.com/shorts'],
        });

        const result = testUrl('https://www.youtube.com/shorts/abc', [general, shorts]);

        expect(result).toEqual({
            kind: 'ok',
            url: 'https://www.youtube.com/shorts/abc',
            hostname: 'www.youtube.com',
            matches: [
                { ruleId: 'general', name: 'YouTube', enabled: true, patterns: ['youtube.com'] },
                {
                    ruleId: 'shorts',
                    name: 'Shorts',
                    enabled: true,
                    patterns: ['youtube.com/shorts'],
                },
            ],
        });
    });

    it('returns an empty match list when no rule matches', () => {
        const result = testUrl('example.com', [makeRule({ patterns: ['other.test'] })]);

        expect(result).toEqual({
            kind: 'ok',
            url: 'https://example.com/',
            hostname: 'example.com',
            matches: [],
        });
    });

    it('includes disabled rules and sorts them after enabled ones', () => {
        const disabled = makeRule({
            id: 'off',
            name: 'Paused',
            enabled: false,
            patterns: ['example.com'],
        });
        const enabled = makeRule({ id: 'on', name: 'Active', patterns: ['example.com'] });

        const result = testUrl('example.com', [disabled, enabled]);

        expect(result.kind).toBe('ok');
        if (result.kind !== 'ok') return;
        expect(result.matches.map((match) => [match.ruleId, match.enabled])).toEqual([
            ['on', true],
            ['off', false],
        ]);
    });

    it('lists all matching patterns of one rule, most specific first', () => {
        const rule = makeRule({ patterns: ['youtube.com', 'youtube.com/shorts'] });

        const result = testUrl('youtube.com/shorts/abc', [rule]);

        expect(result.kind).toBe('ok');
        if (result.kind !== 'ok') return;
        expect(result.matches).toHaveLength(1);
        expect(result.matches[0]?.patterns).toEqual(['youtube.com/shorts', 'youtube.com']);
    });
});
