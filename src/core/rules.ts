/**
 * Site rule matching.
 *
 * A rule's pattern is one of:
 *
 * - `example.com`       — the host and its `www.` variant
 * - `www.example.com`   — only that exact host
 * - `*.example.com`     — the apex and every subdomain at any depth
 * - `example.com/path`  — the host above, but only paths under `/path`
 *
 * Path matching is on segment boundaries (`/shortsfoo` does not match
 * `/shorts`). Ports, queries, fragments, other wildcards and IPv6 are not
 * supported; IPv4 hosts and `localhost` are allowed.
 *
 * Specificity, most specific first:
 *   1. longer path prefix (in segments);
 *   2. an exact host beats a wildcard;
 *   3. the longer host;
 *   4. lexical order (deterministic tie-break).
 *
 * Time on a URL counts toward every enabled rule whose patterns match it.
 * Specificity only picks which of a rule's own patterns is recorded as the
 * `site`, and orders the matching rules.
 */

import type { Rule } from './model';

/** A parsed site rule pattern. */
export interface RulePattern {
    wildcard: boolean;
    /** Host without the `*.` prefix. */
    host: string;
    /** Path prefix including its leading slash, or null for "all paths". */
    pathPrefix: string | null;
}

/**
 * Extract the hostname from a URL string.
 * Returns null if the URL is invalid or not http/https.
 */
export function extractHostname(url: string): string | null {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        return parsed.hostname;
    } catch {
        return null;
    }
}

/** Hostname labels: alphanumeric with internal hyphens. */
const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** Accepts plain hostnames with a 2+ letter TLD, plus IPv4 and `localhost`. */
function isValidHost(host: string): boolean {
    if (!host) return false;
    if (host === 'localhost') return true;

    const ipv4 = /^(\d{1,3})(?:\.(\d{1,3})){3}$/;
    if (ipv4.test(host)) {
        return host.split('.').every((octet) => Number(octet) <= 255);
    }

    const labels = host.split('.');
    if (labels.length < 2) return false;
    if (!labels.every((label) => HOSTNAME_LABEL.test(label))) return false;
    return /^[a-z]{2,}$/.test(labels[labels.length - 1] as string);
}

function isValidPathPrefix(pathPrefix: string): boolean {
    if (!pathPrefix.startsWith('/') || pathPrefix === '/') return false;
    if (/[?#*\s\\]/.test(pathPrefix)) return false;
    return pathPrefix
        .slice(1)
        .split('/')
        .every((segment) => segment.length > 0);
}

/** Parse a pattern; input is trimmed and lowercased first. */
export function parseRulePattern(pattern: string): RulePattern | null {
    if (typeof pattern !== 'string') return null;

    const text = pattern.trim().toLowerCase();
    if (!text) return null;

    let wildcard = false;
    let rest = text;

    if (rest.startsWith('*.')) {
        wildcard = true;
        rest = rest.slice(2);
    } else if (rest.startsWith('*')) {
        return null;
    }

    const slashIndex = rest.indexOf('/');
    const host = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const pathPrefix = slashIndex === -1 ? null : rest.slice(slashIndex);

    if (!isValidHost(host)) return null;
    if (pathPrefix !== null && !isValidPathPrefix(pathPrefix)) return null;

    return { wildcard, host, pathPrefix };
}

export function isValidRulePattern(pattern: string): boolean {
    return parseRulePattern(pattern) !== null;
}

/**
 * Make pasted input friendly before validation: lowercase/trim, strip a
 * scheme, query, fragment, port and trailing slashes.
 */
export function normalizeRuleInput(input: string): string {
    let value = input.trim().toLowerCase();

    value = value.replace(/^https?:\/\//, '');

    const queryIndex = value.indexOf('?');
    const fragmentIndex = value.indexOf('#');
    const cutIndex =
        queryIndex === -1
            ? fragmentIndex
            : fragmentIndex === -1
              ? queryIndex
              : Math.min(queryIndex, fragmentIndex);
    if (cutIndex !== -1) {
        value = value.slice(0, cutIndex);
    }

    value = value.replace(/\/+$/, '');

    const slashIndex = value.indexOf('/');
    const authority = slashIndex === -1 ? value : value.slice(0, slashIndex);
    const rest = slashIndex === -1 ? '' : value.slice(slashIndex);
    const colonIndex = authority.indexOf(':');
    if (colonIndex !== -1) {
        value = authority.slice(0, colonIndex) + rest;
    }

    return value;
}

function hostMatches(rule: RulePattern, hostname: string): boolean {
    if (rule.wildcard) {
        return hostname === rule.host || hostname.endsWith(`.${rule.host}`);
    }

    if (hostname === rule.host) return true;

    // A non-www rule also matches the www variant; a www rule is exact only.
    return !rule.host.startsWith('www.') && hostname === `www.${rule.host}`;
}

function pathMatches(pathPrefix: string | null, pathname: string): boolean {
    if (pathPrefix === null) return true;
    return pathname === pathPrefix || pathname.startsWith(`${pathPrefix}/`);
}

function pathSegmentCount(rule: RulePattern): number {
    return rule.pathPrefix === null ? 0 : rule.pathPrefix.split('/').length - 1;
}

/** Negative means `a` is more specific than `b`. */
function compareSpecificity(
    a: RulePattern,
    b: RulePattern,
    aPattern: string,
    bPattern: string,
): number {
    const pathDiff = pathSegmentCount(b) - pathSegmentCount(a);
    if (pathDiff !== 0) return pathDiff;

    if (a.wildcard !== b.wildcard) return a.wildcard ? 1 : -1;

    const hostDiff = b.host.length - a.host.length;
    if (hostDiff !== 0) return hostDiff;

    return aPattern < bPattern ? -1 : aPattern > bPattern ? 1 : 0;
}

interface PatternMatch {
    pattern: string;
    parsed: RulePattern;
}

interface UrlMatch extends PatternMatch {
    rule: Rule;
}

/** Matching patterns of one list against an already-parsed URL. */
function matchPatternsIn(
    hostname: string,
    pathname: string,
    patterns: readonly string[],
): PatternMatch[] {
    const matches: PatternMatch[] = [];
    for (const pattern of patterns) {
        const parsed = parseRulePattern(pattern);
        if (!parsed) continue;
        if (!hostMatches(parsed, hostname)) continue;
        if (!pathMatches(parsed.pathPrefix, pathname)) continue;
        matches.push({ pattern, parsed });
    }

    matches.sort((a, b) => compareSpecificity(a.parsed, b.parsed, a.pattern, b.pattern));
    return matches;
}

function parseHttpUrl(url: string): URL | null {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed;
    } catch {
        return null;
    }
}

/** Matching patterns of one list, most specific first. */
function matchPatterns(url: string, patterns: readonly string[]): PatternMatch[] {
    const parsedUrl = parseHttpUrl(url);
    if (!parsedUrl) return [];
    // Patterns are lowercase, so paths compare case-insensitively.
    return matchPatternsIn(parsedUrl.hostname, parsedUrl.pathname.toLowerCase(), patterns);
}

/**
 * Every matching pattern across enabled rules, most specific first. Returns
 * one entry per (rule, pattern) pair, including several per rule.
 */
function collectMatches(url: string, rules: readonly Rule[]): UrlMatch[] {
    const parsedUrl = parseHttpUrl(url);
    if (!parsedUrl) return [];
    const hostname = parsedUrl.hostname;
    const pathname = parsedUrl.pathname.toLowerCase();

    const matches: UrlMatch[] = [];
    for (const rule of rules) {
        if (!rule.enabled) continue;
        for (const match of matchPatternsIn(hostname, pathname, rule.patterns)) {
            matches.push({ ...match, rule });
        }
    }

    matches.sort((a, b) => {
        const specificity = compareSpecificity(a.parsed, b.parsed, a.pattern, b.pattern);
        if (specificity !== 0) return specificity;
        return a.rule.id < b.rule.id ? -1 : a.rule.id > b.rule.id ? 1 : 0;
    });
    return matches;
}

/** Every matching pattern, ordered most specific first. */
export function matchingPatterns(url: string, patterns: readonly string[]): string[] {
    return matchPatterns(url, patterns).map((match) => match.pattern);
}

/**
 * The enabled rule owning the most specific matching pattern, with the
 * pattern that matched.
 */
export function ruleForUrl(
    url: string,
    rules: readonly Rule[],
): { rule: Rule; pattern: string } | null {
    const match = collectMatches(url, rules)[0];
    return match ? { rule: match.rule, pattern: match.pattern } : null;
}

/**
 * Every enabled rule matching the URL once, with its most specific matching
 * pattern, ordered most specific first.
 */
export function rulesForUrl(
    url: string,
    rules: readonly Rule[],
): Array<{ rule: Rule; pattern: string }> {
    const seen = new Set<string>();
    const result: Array<{ rule: Rule; pattern: string }> = [];
    for (const match of collectMatches(url, rules)) {
        if (seen.has(match.rule.id)) continue;
        seen.add(match.rule.id);
        result.push({ rule: match.rule, pattern: match.pattern });
    }
    return result;
}

/**
 * Enabled rules with any matching pattern, most specific first and without
 * duplicates (a rule matches at most once).
 */
export function matchingRules(url: string, rules: readonly Rule[]): Rule[] {
    return rulesForUrl(url, rules).map((match) => match.rule);
}
