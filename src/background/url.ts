/** Small URL helpers shared by the engine and the badge. */

/** URL without its fragment: an exemption is bound to the fragmentless URL. */
export function withoutFragment(url: string): string {
    const index = url.indexOf('#');
    return index === -1 ? url : url.slice(0, index);
}

/** Only http(s) pages are ever tracked or redirected. */
export function isHttpUrl(url: string): boolean {
    return url.startsWith('http://') || url.startsWith('https://');
}
