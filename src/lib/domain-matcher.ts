/**
 * Site rule matching utilities.
 *
 * A `DomainConfig.domain` is a *site rule pattern*. Patterns are lowercase
 * after normalization and may take four forms:
 *
 * - `example.com`       — `example.com` and its `www.` variant
 * - `www.example.com`   — only that exact host
 * - `*.example.com`     — `example.com` and every subdomain at any depth
 * - `example.com/shorts` — the host as above, but only when the URL path is
 *                          `/shorts` or starts with `/shorts/`
 *
 * Path matching is on segment boundaries: `/shortsfoo` does not match
 * `example.com/shorts`. Multi-segment prefixes such as `/r/funny` are allowed.
 * Ports, queries, fragments, other wildcards and IPv6 are not supported. IPv4
 * hosts and `localhost` are allowed as plain hosts.
 *
 * Semantics:
 *
 * 1. Tracking: a tab's time counts toward exactly ONE rule, the most specific
 *    matching enabled rule. Specificity ordering:
 *      1. longer path prefix (in segments) wins;
 *      2. then an exact host (or its www variant) beats a wildcard;
 *      3. then the longer host wins;
 *      4. then lexical order, as a deterministic tie-break.
 *
 * 2. Blocking: a URL is blocked if ANY matching enabled rule is blocked. So
 *    when `youtube.com` is blocked, `youtube.com/shorts` is blocked too; when
 *    only `youtube.com/shorts` is blocked, `youtube.com/watch` stays allowed.
 *    Grace periods work the same way: a URL in its own rule's grace period is
 *    still blocked if another matching rule is blocked.
 */

/** A parsed site rule pattern. */
export interface RulePattern {
    /** Whether the host is a `*.` wildcard (matches the apex and subdomains). */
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

// ============================================================
// Pattern parsing and validation
// ============================================================

/** Hostname labels: alphanumeric with internal hyphens. */
const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * Validate a bare host (no wildcard prefix, no path).
 * Accepts plain hostnames with a 2+ letter TLD, plus IPv4 and `localhost`.
 */
function isValidHost(host: string): boolean {
    if (!host) return false;

    if (host === 'localhost') return true;

    // IPv4 literal — every octet must be 0-255.
    const ipv4 = /^(\d{1,3})(?:\.(\d{1,3})){3}$/;
    if (ipv4.test(host)) {
        return host.split('.').every((octet) => Number(octet) <= 255);
    }

    const labels = host.split('.');
    if (labels.length < 2) return false;
    if (!labels.every((label) => HOSTNAME_LABEL.test(label))) return false;

    // Require a letters-only TLD of at least two characters, like the old
    // hostname validation did.
    return /^[a-z]{2,}$/.test(labels[labels.length - 1] as string);
}

/** Validate a path prefix: leading slash, no empty/forbidden segments. */
function isValidPathPrefix(pathPrefix: string): boolean {
    if (!pathPrefix.startsWith('/') || pathPrefix === '/') return false;
    // No query, fragment, wildcard, whitespace or backslash. Colons are fine
    // inside a path; the port rule only applies to the host authority.
    if (/[?#*\s\\]/.test(pathPrefix)) return false;
    return pathPrefix
        .slice(1)
        .split('/')
        .every((segment) => segment.length > 0);
}

/**
 * Parse a site rule pattern into its parts.
 *
 * Input is trimmed and lowercased first. Returns null when the pattern is not
 * a valid rule (see the module docblock for the accepted forms).
 */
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
        // Only the `*.` wildcard form is allowed (`*`, `*example.com`,
        // `**.example.com` and friends are invalid).
        return null;
    }

    const slashIndex = rest.indexOf('/');
    const host = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const pathPrefix = slashIndex === -1 ? null : rest.slice(slashIndex);

    if (!isValidHost(host)) return null;
    if (pathPrefix !== null && !isValidPathPrefix(pathPrefix)) return null;

    return { wildcard, host, pathPrefix };
}

/**
 * Validate a site rule pattern. See the module docblock for the syntax.
 */
export function isValidRulePattern(pattern: string): boolean {
    return parseRulePattern(pattern) !== null;
}

/**
 * Make pasted input friendly before validation:
 * - lowercase and trim;
 * - strip a leading `http://` or `https://`;
 * - strip the query and fragment;
 * - strip the port;
 * - strip a trailing `/` (but keep `/path`).
 *
 * `https://www.youtube.com/shorts/abc?x=1` becomes
 * `www.youtube.com/shorts/abc`.
 */
export function normalizeRuleInput(input: string): string {
    let value = input.trim().toLowerCase();

    value = value.replace(/^https?:\/\//, '');

    // Drop the query and fragment (everything from the first `?` or `#`).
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

    // Strip trailing slashes, but keep the rest of the path.
    value = value.replace(/\/+$/, '');

    // Strip a port from the authority (the part before the first `/`).
    const slashIndex = value.indexOf('/');
    const authority = slashIndex === -1 ? value : value.slice(0, slashIndex);
    const rest = slashIndex === -1 ? '' : value.slice(slashIndex);
    const colonIndex = authority.indexOf(':');
    if (colonIndex !== -1) {
        value = authority.slice(0, colonIndex) + rest;
    }

    return value;
}

// ============================================================
// Matching
// ============================================================

/** Does a rule host match the URL hostname? */
function hostMatches(rule: RulePattern, hostname: string): boolean {
    if (rule.wildcard) {
        return hostname === rule.host || hostname.endsWith(`.${rule.host}`);
    }

    if (hostname === rule.host) return true;

    // A non-www rule also matches the www variant; a www rule is exact only.
    return !rule.host.startsWith('www.') && hostname === `www.${rule.host}`;
}

/** Does a path prefix match the URL pathname on segment boundaries? */
function pathMatches(pathPrefix: string | null, pathname: string): boolean {
    if (pathPrefix === null) return true;
    return pathname === pathPrefix || pathname.startsWith(`${pathPrefix}/`);
}

/** Number of path segments in a rule's prefix (0 when it matches all paths). */
function pathSegmentCount(rule: RulePattern): number {
    return rule.pathPrefix === null ? 0 : rule.pathPrefix.split('/').length - 1;
}

/**
 * Compare two matching rules by specificity.
 * Negative means `a` is more specific than `b`; positive means less specific.
 */
function compareSpecificity(a: RulePattern, b: RulePattern, aPattern: string, bPattern: string) {
    // 1. Longer path prefix (in segments) wins.
    const pathDiff = pathSegmentCount(b) - pathSegmentCount(a);
    if (pathDiff !== 0) return pathDiff;

    // 2. An exact host beats a wildcard.
    if (a.wildcard !== b.wildcard) return a.wildcard ? 1 : -1;

    // 3. The longer host wins.
    const hostDiff = b.host.length - a.host.length;
    if (hostDiff !== 0) return hostDiff;

    // 4. Deterministic lexical tie-break.
    return aPattern < bPattern ? -1 : aPattern > bPattern ? 1 : 0;
}

/**
 * Match a URL against a list of site rule patterns.
 * Returns every matching pattern, ordered most specific first.
 */
export function matchingRules(url: string, patterns: readonly string[]): string[] {
    let parsedUrl: URL;
    try {
        parsedUrl = new URL(url);
    } catch {
        return [];
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return [];
    }

    const hostname = parsedUrl.hostname;
    // Patterns are normalized to lowercase, so compare paths case-insensitively
    // (e.g. `reddit.com/r/askreddit` must match `/r/AskReddit`).
    const pathname = parsedUrl.pathname.toLowerCase();

    const matches: Array<{ pattern: string; rule: RulePattern }> = [];
    for (const pattern of patterns) {
        const rule = parseRulePattern(pattern);
        if (!rule) continue;
        if (!hostMatches(rule, hostname)) continue;
        if (!pathMatches(rule.pathPrefix, pathname)) continue;
        matches.push({ pattern, rule });
    }

    matches.sort((a, b) => compareSpecificity(a.rule, b.rule, a.pattern, b.pattern));
    return matches.map((match) => match.pattern);
}

/**
 * Return the single most specific matching rule, or null.
 */
export function matchRule(url: string, patterns: readonly string[]): string | null {
    return matchingRules(url, patterns)[0] ?? null;
}

/**
 * A URL is blocked when ANY matching rule reports blocked. Returns the most
 * specific matching rule for which `isBlocked` is true, or null.
 *
 * `isBlocked` is synchronous so this stays a pure helper: callers resolve the
 * (possibly async) per-rule state first.
 */
export function findBlockingRule(
    url: string,
    patterns: readonly string[],
    isBlocked: (pattern: string) => boolean,
): string | null {
    for (const pattern of matchingRules(url, patterns)) {
        if (isBlocked(pattern)) return pattern;
    }
    return null;
}
