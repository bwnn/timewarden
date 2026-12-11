import { describe, expect, it } from 'vitest';
import { makeRule } from '../test/factories';
import {
    extractHostname,
    isValidRulePattern,
    matchingPatterns,
    matchingRules,
    normalizeRuleInput,
    parseRulePattern,
    ruleForUrl,
    rulesForUrl,
} from './rules';

describe('extractHostname', () => {
    it('extracts and lowercases the hostname', () => {
        expect(extractHostname('https://youtube.com/watch?v=1')).toBe('youtube.com');
        expect(extractHostname('http://example.com')).toBe('example.com');
        expect(extractHostname('https://www.youtube.com/')).toBe('www.youtube.com');
        expect(extractHostname('https://EXAMPLE.com/Path')).toBe('example.com');
        expect(extractHostname('https://example.com:8080/path')).toBe('example.com');
        expect(extractHostname('https://example.com./path')).toBe('example.com.');
    });

    it('returns null for non-http(s) and invalid URLs', () => {
        for (const url of [
            'about:blank',
            'moz-extension://abc/popup.html',
            'file:///home/user/page.html',
            'ftp://example.com',
            'not a url',
            '',
        ]) {
            expect(extractHostname(url)).toBeNull();
        }
    });
});

describe('parseRulePattern', () => {
    const valid: Array<[string, { wildcard: boolean; host: string; pathPrefix: string | null }]> = [
        ['example.com', { wildcard: false, host: 'example.com', pathPrefix: null }],
        ['www.example.com', { wildcard: false, host: 'www.example.com', pathPrefix: null }],
        ['*.example.com', { wildcard: true, host: 'example.com', pathPrefix: null }],
        ['example.com/shorts', { wildcard: false, host: 'example.com', pathPrefix: '/shorts' }],
        ['example.com/r/funny', { wildcard: false, host: 'example.com', pathPrefix: '/r/funny' }],
        [
            'example.com/wiki/File:Name',
            { wildcard: false, host: 'example.com', pathPrefix: '/wiki/file:name' },
        ],
        ['*.example.com/path', { wildcard: true, host: 'example.com', pathPrefix: '/path' }],
        ['localhost', { wildcard: false, host: 'localhost', pathPrefix: null }],
        ['localhost/app', { wildcard: false, host: 'localhost', pathPrefix: '/app' }],
        ['192.168.1.10', { wildcard: false, host: '192.168.1.10', pathPrefix: null }],
        ['  Example.COM  ', { wildcard: false, host: 'example.com', pathPrefix: null }],
        ['*.Example.com/Shorts', { wildcard: true, host: 'example.com', pathPrefix: '/shorts' }],
    ];

    it.each(valid)('parses %s', (pattern, expected) => {
        expect(parseRulePattern(pattern)).toEqual(expected);
        expect(isValidRulePattern(pattern)).toBe(true);
    });

    const invalid = [
        '',
        '   ',
        '*',
        '*.',
        '**.example.com',
        '*example.com',
        'example.com:8080',
        'exa mple.com',
        'example.com/a?b',
        'example.com/a#b',
        'example.com?x=1',
        'example.com#frag',
        '/',
        '/foo',
        '/example.com',
        'example.com/',
        'example.com//x',
        'http://example.com',
        'https://example.com',
        '192.168.1.256',
        'example.c',
        'example',
        'example..com',
        '-example.com',
        'example-.com',
        '*.example.com/',
    ];

    it.each(invalid)('rejects %j', (pattern) => {
        expect(parseRulePattern(pattern)).toBeNull();
        expect(isValidRulePattern(pattern)).toBe(false);
    });
});

describe('normalizeRuleInput', () => {
    const cases: Array<[string, string]> = [
        ['  YouTube.COM  ', 'youtube.com'],
        ['https://www.youtube.com/shorts/abc?x=1', 'www.youtube.com/shorts/abc'],
        ['http://example.com', 'example.com'],
        ['https://example.com:8080/path', 'example.com/path'],
        ['example.com:8080', 'example.com'],
        ['example.com/', 'example.com'],
        ['example.com/path/', 'example.com/path'],
        ['example.com/path///', 'example.com/path'],
        ['example.com#frag', 'example.com'],
        ['example.com/path?q=1#frag', 'example.com/path'],
        ['*.Example.com/Shorts', '*.example.com/shorts'],
        ['www.youtube.com/shorts/abc?x=1', 'www.youtube.com/shorts/abc'],
        ['example.com/r/funny/', 'example.com/r/funny'],
        ['', ''],
    ];

    it.each(cases)('normalizes %j to %j', (input, expected) => {
        expect(normalizeRuleInput(input)).toBe(expected);
    });
});

describe('matchingPatterns', () => {
    function matches(pattern: string, url: string): boolean {
        return matchingPatterns(url, [pattern]).includes(pattern);
    }

    it('matches exact hosts and the www variant', () => {
        expect(matches('example.com', 'https://example.com/')).toBe(true);
        expect(matches('example.com', 'https://www.example.com/')).toBe(true);
        expect(matches('example.com', 'https://music.example.com/')).toBe(false);
        expect(matches('example.com', 'https://notexample.com/')).toBe(false);
        expect(matches('example.com', 'https://example.com.evil.test/')).toBe(false);
    });

    it('matches path prefixes case-insensitively', () => {
        expect(matches('reddit.com/r/askreddit', 'https://www.reddit.com/r/AskReddit/')).toBe(true);
        expect(matches('reddit.com/r/askreddit', 'https://reddit.com/R/ASKREDDIT')).toBe(true);
    });

    it('matches a www pattern only against that host', () => {
        expect(matches('www.example.com', 'https://www.example.com/')).toBe(true);
        expect(matches('www.example.com', 'https://example.com/')).toBe(false);
        expect(matches('www.example.com', 'https://www.www.example.com/')).toBe(false);
    });

    it('matches a wildcard at the apex and any subdomain depth', () => {
        expect(matches('*.example.com', 'https://example.com/')).toBe(true);
        expect(matches('*.example.com', 'https://www.example.com/')).toBe(true);
        expect(matches('*.example.com', 'https://a.example.com/')).toBe(true);
        expect(matches('*.example.com', 'https://a.b.c.example.com/')).toBe(true);
        expect(matches('*.example.com', 'https://notexample.com/')).toBe(false);
        expect(matches('*.example.com', 'https://example.com.evil.test/')).toBe(false);
    });

    it('matches a path prefix on segment boundaries', () => {
        expect(matches('example.com/shorts', 'https://example.com/shorts')).toBe(true);
        expect(matches('example.com/shorts', 'https://example.com/shorts/')).toBe(true);
        expect(matches('example.com/shorts', 'https://example.com/shorts/abc')).toBe(true);
        expect(matches('example.com/shorts', 'https://www.example.com/shorts')).toBe(true);
        expect(matches('example.com/shorts', 'https://example.com/shortsfoo')).toBe(false);
        expect(matches('example.com/shorts', 'https://example.com/watch')).toBe(false);
        expect(matches('example.com/shorts', 'https://example.com/')).toBe(false);
    });

    it('matches multi-segment path prefixes', () => {
        expect(matches('example.com/r/funny', 'https://example.com/r/funny')).toBe(true);
        expect(matches('example.com/r/funny', 'https://example.com/r/funny/1')).toBe(true);
        expect(matches('example.com/r/funny', 'https://example.com/r/funnyish')).toBe(false);
        expect(matches('example.com/r/funny', 'https://example.com/r')).toBe(false);
    });

    it('combines a wildcard host with a path prefix', () => {
        expect(matches('*.example.com/path', 'https://example.com/path')).toBe(true);
        expect(matches('*.example.com/path', 'https://a.example.com/path')).toBe(true);
        expect(matches('*.example.com/path', 'https://a.b.example.com/path/x')).toBe(true);
        expect(matches('*.example.com/path', 'https://a.example.com/pathological')).toBe(false);
        expect(matches('*.example.com/path', 'https://a.example.com/other')).toBe(false);
    });

    it('matches uppercase URLs', () => {
        expect(matches('example.com', 'https://WWW.Example.COM/')).toBe(true);
    });

    it('returns [] for non-http URLs and ignores invalid patterns', () => {
        for (const url of [
            'about:blank',
            'moz-extension://abc/popup.html',
            'file:///home/user/page.html',
            'ftp://example.com',
            'not a url',
            '',
        ]) {
            expect(matchingPatterns(url, ['example.com'])).toEqual([]);
        }
        expect(matchingPatterns('https://example.com/', ['*', 'example.com'])).toEqual([
            'example.com',
        ]);
    });
});

describe('specificity ordering', () => {
    it('prefers the longer path prefix (in segments)', () => {
        const patterns = ['example.com', 'example.com/shorts', 'example.com/shorts/abc'];
        expect(matchingPatterns('https://example.com/shorts/abc', patterns)).toEqual([
            'example.com/shorts/abc',
            'example.com/shorts',
            'example.com',
        ]);
    });

    it('prefers an exact host over a wildcard at the same path depth', () => {
        expect(matchingPatterns('https://example.com/', ['*.example.com', 'example.com'])).toEqual([
            'example.com',
            '*.example.com',
        ]);
        expect(
            matchingPatterns('https://www.example.com/', ['*.example.com', 'www.example.com']),
        ).toEqual(['www.example.com', '*.example.com']);
    });

    it('prefers the longer host between wildcards', () => {
        expect(
            matchingPatterns('https://a.sub.example.com/', ['*.example.com', '*.sub.example.com']),
        ).toEqual(['*.sub.example.com', '*.example.com']);
    });

    it('uses lexical order as a deterministic tie-break', () => {
        expect(matchingPatterns('https://example.com/', ['Example.com', 'example.com'])).toEqual([
            'Example.com',
            'example.com',
        ]);
    });
});

describe('ruleForUrl', () => {
    const broad = makeRule({ id: 'broad', patterns: ['youtube.com'] });
    const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });

    it('returns the most specific rule and the pattern that matched', () => {
        expect(ruleForUrl('https://youtube.com/shorts/abc', [broad, shorts])).toEqual({
            rule: shorts,
            pattern: 'youtube.com/shorts',
        });
        expect(ruleForUrl('https://youtube.com/watch', [broad, shorts])).toEqual({
            rule: broad,
            pattern: 'youtube.com',
        });
    });

    it('returns null without a match or for non-http URLs', () => {
        expect(ruleForUrl('https://example.com/', [broad, shorts])).toBeNull();
        expect(ruleForUrl('about:blank', [broad])).toBeNull();
    });

    it('ignores disabled rules', () => {
        const disabled = makeRule({ id: 'off', patterns: ['example.com'], enabled: false });
        expect(ruleForUrl('https://example.com/', [disabled])).toBeNull();
    });

    it('picks the most specific pattern of a multi-pattern rule', () => {
        const rule = makeRule({ id: 'multi', patterns: ['*.example.com', 'example.com/shorts'] });
        expect(ruleForUrl('https://www.example.com/shorts', [rule])).toEqual({
            rule,
            pattern: 'example.com/shorts',
        });
    });
});

describe('rulesForUrl', () => {
    it('returns every matching rule once with its most specific pattern', () => {
        const broad = makeRule({ id: 'broad', patterns: ['youtube.com', '*.youtube.com'] });
        const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });
        const unrelated = makeRule({ id: 'other', patterns: ['example.com'] });

        expect(rulesForUrl('https://youtube.com/shorts/abc', [broad, shorts, unrelated])).toEqual([
            { rule: shorts, pattern: 'youtube.com/shorts' },
            { rule: broad, pattern: 'youtube.com' },
        ]);
    });

    it('orders rules most specific first', () => {
        const wildcard = makeRule({ id: 'wildcard', patterns: ['*.example.com'] });
        const exact = makeRule({ id: 'exact', patterns: ['example.com'] });
        const path = makeRule({ id: 'path', patterns: ['example.com/shorts'] });

        expect(
            rulesForUrl('https://example.com/shorts', [wildcard, exact, path]).map(
                (match) => match.rule.id,
            ),
        ).toEqual(['path', 'exact', 'wildcard']);
    });

    it('skips disabled rules, non-http URLs and non-matches', () => {
        const disabled = makeRule({ id: 'off', patterns: ['example.com'], enabled: false });
        expect(rulesForUrl('https://example.com/', [disabled])).toEqual([]);
        expect(rulesForUrl('about:blank', [makeRule()])).toEqual([]);
        expect(rulesForUrl('https://other.test/', [makeRule()])).toEqual([]);
    });
});

describe('matchingRules', () => {
    it('returns every matching enabled rule, most specific first', () => {
        const rules = [
            makeRule({ id: 'wildcard', patterns: ['*.example.com'] }),
            makeRule({ id: 'exact', patterns: ['example.com'] }),
            makeRule({ id: 'path', patterns: ['example.com/shorts'] }),
        ];
        expect(matchingRules('https://example.com/shorts', rules).map((rule) => rule.id)).toEqual([
            'path',
            'exact',
            'wildcard',
        ]);
    });

    it('returns a multi-pattern rule once, even when several patterns match', () => {
        const rule = makeRule({ id: 'multi', patterns: ['example.com', 'www.example.com'] });
        expect(matchingRules('https://www.example.com/', [rule])).toEqual([rule]);
    });

    it('skips disabled rules and unrelated URLs', () => {
        const rules = [
            makeRule({ id: 'off', patterns: ['example.com'], enabled: false }),
            makeRule({ id: 'other', patterns: ['other.com'] }),
        ];
        expect(matchingRules('https://example.com/', rules)).toEqual([]);
    });
});
