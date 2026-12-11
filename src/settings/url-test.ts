/**
 * Settings-page "Test a URL" helper: which rules a web address matches, and
 * through which patterns.
 *
 * Free of Svelte and browser APIs so the page logic can be unit-tested in
 * Node. A URL may match several rules; every match is listed, disabled rules
 * included, so the user can see the full picture rather than only the rule
 * that would win.
 */

import type { Rule } from '$core/model';
import { matchingPatterns } from '$core/rules';

export interface UrlTestMatch {
    ruleId: string;
    name: string;
    enabled: boolean;
    /** This rule's patterns that match, most specific first. */
    patterns: string[];
}

export type UrlTestResult =
    | { kind: 'empty' }
    | { kind: 'invalid' }
    | { kind: 'ok'; url: string; hostname: string; matches: UrlTestMatch[] };

/** A scheme such as `https:` or `ftp:`; anything else is assumed scheme-less. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function testUrl(input: string, rules: readonly Rule[]): UrlTestResult {
    const text = input.trim();
    if (text === '') return { kind: 'empty' };

    const candidate = HAS_SCHEME.test(text) ? text : `https://${text}`;

    let url: URL;
    try {
        url = new URL(candidate);
    } catch {
        return { kind: 'invalid' };
    }

    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname === '') {
        return { kind: 'invalid' };
    }

    const matches: UrlTestMatch[] = [];
    for (const rule of rules) {
        const patterns = matchingPatterns(url.href, rule.patterns);
        if (patterns.length === 0) continue;
        matches.push({
            ruleId: rule.id,
            name: rule.name,
            enabled: rule.enabled,
            patterns,
        });
    }

    // Stable sort: enabled rules first, rules keep their given order otherwise.
    matches.sort((a, b) => Number(b.enabled) - Number(a.enabled));

    return { kind: 'ok', url: url.href, hostname: url.hostname, matches };
}
