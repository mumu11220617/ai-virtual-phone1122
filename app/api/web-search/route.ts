import type { NextRequest } from "next/server";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

type SearchItem = { title: string; url: string; snippet: string };

function decodeEntities(input: string): string {
    return String(input || "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, "\"")
        .replace(/&#39;/gi, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function stripHtml(input: string): string {
    return decodeEntities(String(input || "").replace(/<[^>]*>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
}

async function searchTavily(query: string, limit: number, apiKey: string): Promise<SearchItem[]> {
    const res = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: limit,
            search_depth: "basic",
            include_answer: false,
        }),
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`tavily ${res.status}`);
    const data = await res.json() as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return (data.results || []).slice(0, limit).map(item => ({
        title: String(item.title || "").trim(),
        url: String(item.url || "").trim(),
        snippet: String(item.content || "").replace(/\s+/g, " ").trim().slice(0, 240),
    })).filter(item => item.title && item.url);
}

async function searchDuckDuckGoLite(query: string, limit: number): Promise<SearchItem[]> {
    const res = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
            "Accept-Language": "zh-CN,zh;q=0.9",
        },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const re = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>[\s\S]*?<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;
    const items: SearchItem[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && items.length < limit) {
        let href = decodeEntities(m[1]).trim();
        const um = href.match(/[?&]uddg=([^&]+)/);
        if (um) {
            try { href = decodeURIComponent(um[1]); } catch { /* keep */ }
        }
        if (href.startsWith("//")) href = "https:" + href;
        const title = stripHtml(m[2]);
        const snippet = stripHtml(m[3]).slice(0, 240);
        if (!title || !/^https?:\/\//i.test(href)) continue;
        items.push({ title, url: href, snippet });
    }
    return items;
}

async function searchDuckDuckGoViaJina(query: string, limit: number): Promise<SearchItem[]> {
    const res = await fetch(`https://r.jina.ai/http://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return [];
    const md = await res.text();
    const body = md.split("Markdown Content:").pop() || md;
    const re = /(?:^|\n)\d+\.\[([^\]]+)\]\(([^)]+)\)\n([\s\S]*?)(?=\n\d+\.\[|$)/g;
    const items: SearchItem[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) && items.length < limit) {
        let href = m[2].trim();
        const um = href.match(/[?&]uddg=([^&]+)/);
        if (um) {
            try { href = decodeURIComponent(um[1]); } catch { /* keep */ }
        }
        const restLines = m[3].split("\n").map(line => line.trim()).filter(Boolean);
        const snippet = restLines.slice(0, 1).join(" ").slice(0, 240);
        const title = decodeEntities(m[1]).trim();
        if (!title || !/^https?:\/\//i.test(href)) continue;
        items.push({ title, url: href, snippet });
    }
    return items;
}

async function searchBingRss(query: string, limit: number): Promise<SearchItem[]> {
    const res = await fetch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}`, {
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
            "Accept-Language": "zh-CN,zh;q=0.9",
        },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items: SearchItem[] = [];
    const re = /<item>([\s\S]*?)<\/item>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) && items.length < limit) {
        const block = m[1];
        const title = stripHtml((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "");
        const link = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || "").trim();
        const desc = stripHtml((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || "").slice(0, 240);
        if (title && /^https?:\/\//i.test(link)) items.push({ title, url: link, snippet: desc });
    }
    return items;
}

async function search360(query: string, limit: number): Promise<SearchItem[]> {
    const res = await fetch(`https://www.so.com/s?q=${encodeURIComponent(query)}`, {
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
            "Accept-Language": "zh-CN,zh;q=0.9",
        },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const parts = html.split(/<li[^>]*class="[^"]*res-list[^"]*"[^>]*>/i).slice(1);
    const items: SearchItem[] = [];
    for (const part of parts) {
        if (items.length >= limit) break;
        const chunk = part.split(/<\/li>/i)[0];
        const titleMatch = chunk.match(/<h3[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
        const hrefMatch = chunk.match(/<h3[^>]*>[\s\S]*?<a[^>]*data-mdurl="([^"]+)"/i)
            || chunk.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"/i);
        if (!titleMatch || !hrefMatch) continue;
        const title = stripHtml(titleMatch[1]);
        const href = decodeEntities(hrefMatch[1]).trim();
        if (!title || !/^https?:\/\//i.test(href)) continue;
        const snippetMatch = chunk.match(/data-result-summary[^>]*>([\s\S]*?)<\/span>/i)
            || chunk.match(/<p[^>]*class="[^"]*res-desc[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
        const snippet = snippetMatch ? stripHtml(snippetMatch[1]).slice(0, 240) : "";
        items.push({ title, url: href, snippet });
    }
    return items;
}

export async function GET(req: NextRequest) {
    const query = (req.nextUrl.searchParams.get("query") || "").trim();
    const rawLimit = Number(req.nextUrl.searchParams.get("limit") || "5");
    const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 5, 8));
    if (!query) {
        return new Response("缺少搜索关键词 query", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    let items: SearchItem[] = [];
    let provider = "";
    const tries: string[] = [];
    const tavilyKey = (process.env.TAVILY_API_KEY || "").trim();
    if (tavilyKey) {
        try {
            items = await searchTavily(query, limit, tavilyKey);
            provider = "Tavily";
            tries.push(`tavily:${items.length}`);
        } catch (e) { tries.push(`tavily:err:${e instanceof Error ? e.message : "x"}`); }
    }
    if (items.length === 0) {
        try {
            items = await searchDuckDuckGoLite(query, limit);
            if (items.length > 0) provider = "DuckDuckGo";
            tries.push(`ddg:${items.length}`);
        } catch (e) { tries.push(`ddg:err:${e instanceof Error ? e.message : "x"}`); }
    }
    if (items.length === 0) {
        try {
            items = await searchDuckDuckGoViaJina(query, limit);
            if (items.length > 0) provider = "DuckDuckGo";
            tries.push(`ddgJina:${items.length}`);
        } catch (e) { tries.push(`ddgJina:err:${e instanceof Error ? e.message : "x"}`); }
    }
    if (items.length === 0) {
        try {
            items = await searchBingRss(query, limit);
            if (items.length > 0) provider = "Bing";
            tries.push(`bing:${items.length}`);
        } catch (e) { tries.push(`bing:err:${e instanceof Error ? e.message : "x"}`); }
    }
    if (items.length === 0) {
        try {
            items = await search360(query, limit);
            if (items.length > 0) provider = "360搜索";
            tries.push(`360:${items.length}`);
        } catch (e) { tries.push(`360:err:${e instanceof Error ? e.message : "x"}`); }
    }

    if (req.nextUrl.searchParams.get("debug") === "1") {
        return new Response(`debug: ${tries.join(" | ")}`, {
            headers: { "content-type": "text/plain; charset=utf-8" },
        });
    }

    if (items.length === 0) {
        return new Response("没有搜到结果，换个关键词试试。", {
            headers: { "content-type": "text/plain; charset=utf-8" },
        });
    }

    const lines = items.map((item, index) => {
        const linesForItem = [`${index + 1}. ${item.title}`, `   ${item.url}`];
        if (item.snippet) linesForItem.push(`   ${item.snippet}`);
        return linesForItem.join("\n");
    });
    const text = `搜索：${query}（${provider}）\n\n${lines.join("\n\n")}`.slice(0, 1900);
    return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
