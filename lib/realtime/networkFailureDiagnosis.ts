export type FetchFailureKind = 'offline' | 'blocked' | 'timeout' | 'aborted' | 'bad-url' | 'mixed-content' | 'dns' | 'refused' | 'cors' | 'network' | 'unknown';
export const parseTargetUrl = (url: string, base?: string): { ok: boolean; origin: string; host: string; protocol: string; href: string } => {
    try {
        const parsed = new URL(url, base || (typeof location !== 'undefined' ? location.href : undefined));
        return { ok: true, origin: parsed.origin, host: parsed.host, protocol: parsed.protocol, href: parsed.href };
    } catch {
        return { ok: false, origin: '', host: '', protocol: '', href: url };
    }
};
export const classifyFetchFailure = (ctx: { url: string; error?: unknown }): FetchFailureKind => {
    const err = ctx.error as { name?: string; message?: string } | undefined;
    const name = err?.name || '';
    const message = err?.message || '';
    if (name === 'TimeoutError' || /timed?\s?out|timeout/i.test(message)) return 'timeout';
    if (name === 'AbortError') return 'aborted';
    if (!parseTargetUrl(ctx.url).ok) return 'bad-url';
    if (/failed to fetch|networkerror/i.test(message)) return 'network';
    return 'unknown';
};
export const summarizeHtmlErrorBody = (html: string): { headline: string; detailSummary: string } => {
    const bounded = typeof html === 'string' ? html.slice(0, 65536) : '';
    const titleMatch = bounded.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const h1Match = bounded.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const clean = (s?: string) => (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const headline = clean(titleMatch?.[1]) || clean(h1Match?.[1]) || bounded.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || '网关返回 HTML 错误页';
    return { headline, detailSummary: headline };
};
