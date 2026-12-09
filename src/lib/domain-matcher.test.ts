import { describe, expect, it } from 'vitest';
import {
    extractHostname,
    findBlockingRule,
    isValidRulePattern,
    matchingRules,
    matchRule,
    normalizeRuleInput,
    parseRulePattern,
} from './domain-matcher';

describe('extractHostname', () => {
    it('extracts the hostname from http and https URLs', () => {
        expect(extractHostname('https://youtube.com/watch?v=1')).toBe('youtube.com');
        expect(extractHostname('http://example.com')).toBe('example.com');
    });

    it('keeps the www prefix', () => {
        expect(extractHostname('https://www.youtube.com/')).toBe('www.youtube.com');
    });

    it('lowercases the hostname', () => {
        expect(extractHostname('https://EXAMPLE.com/Path')).toBe('example.com');
    });

    it('strips the port', () => {
        expect(extractHostname('https://example.com:8080/path')).toBe('example.com');
    });

    it('preserves a trailing dot', () => {
        expect(extractHostname('https://example.com./path')).toBe('example.com.');
    });

    it('returns null for non-http(s) URLs', () => {
        expect(extractHostname('about:blank')).toBeNull();
        expect(extractHostname('moz-extension://abc/popup.html')).toBeNull();
        expect(extractHostname('file:///home/user/page.html')).toBeNull();
        expect(extractHostname('ftp://example.com')).toBeNull();
    });

    it('returns null for invalid URLs', () => {
        expect(extractHostname('not a url')).toBeNull();
        expect(extractHostname('')).toBeNull();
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

    it('produces a valid pattern from a pasted URL', () => {
        const normalized = normalizeRuleInput('https://www.youtube.com/shorts/abc?x=1');
        expect(normalized).toBe('www.youtube.com/shorts/abc');
        expect(isValidRulePattern(normalized)).toBe(true);
    });
});

describe('matchingRules / matchRule', () => {
    function matches(pattern: string, url: string): boolean {
        return matchingRules(url, [pattern]).includes(pattern);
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

    it('matches a wildcard at the apex and at any subdomain depth', () => {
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

    it('matches URLs whose host is uppercase', () => {
        expect(matches('example.com', 'https://WWW.Example.COM/')).toBe(true);
    });

    it('returns null / [] for non-http URLs', () => {
        const urls = [
            'about:blank',
            'moz-extension://abc/popup.html',
            'file:///home/user/page.html',
            'ftp://example.com',
            'not a url',
            '',
        ];
        for (const url of urls) {
            expect(matchingRules(url, ['example.com'])).toEqual([]);
            expect(matchRule(url, ['example.com'])).toBeNull();
        }
    });

    it('ignores invalid patterns and returns null for an empty list', () => {
        expect(matchingRules('https://example.com/', ['*', 'example.com'])).toEqual([
            'example.com',
        ]);
        expect(matchRule('https://example.com/', [])).toBeNull();
    });
});

describe('specificity ordering', () => {
    it('prefers the longer path prefix (in segments)', () => {
        const patterns = ['example.com', 'example.com/shorts', 'example.com/shorts/abc'];
        expect(matchRule('https://example.com/shorts/abc', patterns)).toBe(
            'example.com/shorts/abc',
        );
        expect(matchRule('https://example.com/shorts', patterns)).toBe('example.com/shorts');
        expect(matchRule('https://example.com/watch', patterns)).toBe('example.com');
    });

    it('prefers an exact host over a wildcard at the same path depth', () => {
        expect(matchRule('https://example.com/', ['*.example.com', 'example.com'])).toBe(
            'example.com',
        );
        expect(matchRule('https://www.example.com/', ['*.example.com', 'www.example.com'])).toBe(
            'www.example.com',
        );
    });

    it('prefers the longer host between wildcards', () => {
        const patterns = ['*.example.com', '*.sub.example.com'];
        expect(matchRule('https://a.sub.example.com/', patterns)).toBe('*.sub.example.com');
    });

    it('uses lexical order as a deterministic tie-break', () => {
        // Same parsed rule, differing only by case: the lowercase-normalized
        // forms are identical, so the raw strings tie on everything else.
        const patterns = ['Example.com', 'example.com'];
        expect(matchingRules('https://example.com/', patterns)).toEqual([
            'Example.com',
            'example.com',
        ]);
    });

    it('returns every match ordered most specific first', () => {
        const patterns = ['example.com', 'example.com/shorts', '*.example.com', 'www.example.com'];
        expect(matchingRules('https://www.example.com/shorts', patterns)).toEqual([
            'example.com/shorts',
            'www.example.com',
            'example.com',
            '*.example.com',
        ]);
        expect(matchingRules('https://www.example.com/watch', patterns)).toEqual([
            'www.example.com',
            'example.com',
            '*.example.com',
        ]);
    });
});

describe('findBlockingRule', () => {
    it('returns the most specific blocked matching rule', () => {
        const patterns = ['youtube.com', 'youtube.com/shorts'];
        expect(findBlockingRule('https://youtube.com/shorts/abc', patterns, () => true)).toBe(
            'youtube.com/shorts',
        );
    });

    it('blocks through a broader rule when the specific rule is not blocked', () => {
        const patterns = ['youtube.com', 'youtube.com/shorts'];
        expect(
            findBlockingRule(
                'https://youtube.com/shorts/abc',
                patterns,
                (pattern) => pattern === 'youtube.com',
            ),
        ).toBe('youtube.com');
    });

    it('does not block an unrelated path when only the path rule is blocked', () => {
        const patterns = ['youtube.com', 'youtube.com/shorts'];
        expect(
            findBlockingRule(
                'https://youtube.com/watch',
                patterns,
                (pattern) => pattern === 'youtube.com/shorts',
            ),
        ).toBeNull();
    });

    it('returns null when nothing matches or nothing is blocked', () => {
        expect(findBlockingRule('https://example.com/', ['youtube.com'], () => true)).toBeNull();
        expect(findBlockingRule('https://youtube.com/', ['youtube.com'], () => false)).toBeNull();
    });

    it('treats a rule in its own grace period as not blocked but still allows other rules', () => {
        // Simulates: `youtube.com/shorts` is in grace (not blocked), while
        // `youtube.com` is blocked — the URL is still blocked by the broader rule.
        const patterns = ['youtube.com', 'youtube.com/shorts'];
        const inGrace = new Set(['youtube.com/shorts']);
        const blocked = new Set(['youtube.com', 'youtube.com/shorts']);
        expect(
            findBlockingRule(
                'https://youtube.com/shorts',
                patterns,
                (pattern) => blocked.has(pattern) && !inGrace.has(pattern),
            ),
        ).toBe('youtube.com');
    });
});
