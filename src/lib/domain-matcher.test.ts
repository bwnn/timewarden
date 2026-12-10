import { describe, expect, it } from 'vitest';
import { extractHostname, isValidDomain, matchDomain, normalizeDomain } from './domain-matcher';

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
        // Current behaviour: the URL parser keeps the DNS root dot.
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

describe('matchDomain', () => {
    const tracked = ['youtube.com', 'www.example.com', 'x.com'];

    it('matches an exact hostname', () => {
        expect(matchDomain('https://youtube.com/watch', tracked)).toBe('youtube.com');
    });

    it('matches the www variant of a non-www config', () => {
        expect(matchDomain('https://www.youtube.com/', tracked)).toBe('youtube.com');
    });

    it('does not match a www config against the bare hostname', () => {
        expect(matchDomain('https://example.com/', tracked)).toBeNull();
        expect(matchDomain('https://www.example.com/', tracked)).toBe('www.example.com');
    });

    it('does not infer other subdomains', () => {
        expect(matchDomain('https://music.youtube.com/', tracked)).toBeNull();
    });

    it('does not match unrelated domains that share a suffix', () => {
        expect(matchDomain('https://netflix.com/', tracked)).toBeNull();
        expect(matchDomain('https://notyoutube.com/', tracked)).toBeNull();
        expect(matchDomain('https://youtube.com.evil.test/', tracked)).toBeNull();
    });

    it('matches uppercase URLs after the URL parser normalizes the host', () => {
        expect(matchDomain('https://X.COM/', tracked)).toBe('x.com');
    });

    it('returns null for non-http URLs', () => {
        expect(matchDomain('about:blank', tracked)).toBeNull();
        expect(matchDomain('moz-extension://abc/popup.html', tracked)).toBeNull();
    });

    it('returns null for an empty tracked list', () => {
        expect(matchDomain('https://youtube.com/', [])).toBeNull();
    });
});

describe('isValidDomain', () => {
    it('accepts bare hostnames', () => {
        expect(isValidDomain('youtube.com')).toBe(true);
        expect(isValidDomain('www.example.co.uk')).toBe(true);
        expect(isValidDomain('a-b.example.com')).toBe(true);
    });

    it('rejects protocols, paths, ports, spaces and empty values', () => {
        expect(isValidDomain('')).toBe(false);
        expect(isValidDomain('   ')).toBe(false);
        expect(isValidDomain('https://youtube.com')).toBe(false);
        expect(isValidDomain('youtube.com/watch')).toBe(false);
        expect(isValidDomain('youtube.com?x=1')).toBe(false);
        expect(isValidDomain('youtube.com#frag')).toBe(false);
        expect(isValidDomain('youtube.com:8080')).toBe(false);
        expect(isValidDomain('you tube.com')).toBe(false);
    });

    it('requires at least one dot and a TLD of 2+ letters', () => {
        expect(isValidDomain('localhost')).toBe(false);
        expect(isValidDomain('example.c')).toBe(false);
    });
});

describe('normalizeDomain', () => {
    it('trims, lowercases and strips trailing dots', () => {
        expect(normalizeDomain('  YouTube.COM.  ')).toEqual({
            domain: 'youtube.com',
            hasWww: false,
        });
    });

    it('strips multiple trailing dots', () => {
        expect(normalizeDomain('example.com..')).toEqual({
            domain: 'example.com',
            hasWww: false,
        });
    });

    it('preserves and reports the www prefix', () => {
        expect(normalizeDomain('WWW.Example.com')).toEqual({
            domain: 'www.example.com',
            hasWww: true,
        });
    });
});
