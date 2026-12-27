// lib/worldbook-text-import.ts — 把纯文本/文档解析成世界书（按标题分条，过长再切块）

import { createWorldBook } from "./settings-storage";
import type { WorldBookConfig, WorldBookEntry } from "./settings-types";

const MAX_ENTRY_CHARS = 1200;

type Section = { title: string; lines: string[] };

function detectHeading(line: string): { title: string; level: number } | null {
    const text = line.trim();
    if (!text || text.length > 40) return null;
    let match = /^(#{1,6})\s+(.+)$/.exec(text);
    if (match) return { title: match[2].trim(), level: match[1].length };
    match = /^【(.{1,30})】$/.exec(text);
    if (match) return { title: match[1].trim(), level: 2 };
    match = /^(第[一二三四五六七八九十百零〇\d]+[章节回卷部篇集].{0,24})$/.exec(text);
    if (match) return { title: match[1].trim(), level: 1 };
    match = /^([一二三四五六七八九十]+[、.．]\s*.{1,24})$/.exec(text);
    if (match) return { title: match[1].trim(), level: 2 };
    match = /^(\d{1,2}[、.．)）]\s*.{1,24})$/.exec(text);
    if (match) return { title: match[1].trim(), level: 3 };
    return null;
}

function cleanKey(title: string): string {
    return title
        .replace(/^(#+|第[一二三四五六七八九十百零〇\d]+[章节回卷部篇集]|[一二三四五六七八九十]+[、.．]|\d{1,2}[、.．)）]|\s+)+/g, "")
        .replace(/[【】\[\]《》()（）"'“”‘’]/g, "")
        .replace(/[，。,.、:：;；!?！？\s]+/g, " ")
        .trim()
        .slice(0, 24);
}

function splitLongBody(body: string): string[] {
    if (body.length <= MAX_ENTRY_CHARS) return [body];
    const chunks: string[] = [];
    const paragraphs = body.split(/\n{2,}/).map((item) => item.trim()).filter(Boolean);
    let current = "";
    const flush = () => {
        if (current.trim()) chunks.push(current.trim());
        current = "";
    };
    for (const paragraph of paragraphs) {
        if (paragraph.length > MAX_ENTRY_CHARS) {
            flush();
            for (let i = 0; i < paragraph.length; i += MAX_ENTRY_CHARS) {
                chunks.push(paragraph.slice(i, i + MAX_ENTRY_CHARS));
            }
            continue;
        }
        if (current && current.length + paragraph.length + 2 > MAX_ENTRY_CHARS) flush();
        current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
    flush();
    return chunks.length > 0 ? chunks : [body.slice(0, MAX_ENTRY_CHARS)];
}

export function parseWorldBookFromPlainText(rawText: string, fileName: string): WorldBookConfig {
    const text = rawText.replace(/\r\n?/g, "\n").trim();
    const name = fileName.replace(/\.[^.]+$/, "").trim() || "导入的世界书";
    const book = createWorldBook(name);

    const sections: Section[] = [];
    let current: Section = { title: "", lines: [] };
    for (const line of text.split("\n")) {
        const heading = detectHeading(line);
        if (heading) {
            if (current.title || current.lines.some((item) => item.trim())) sections.push(current);
            current = { title: heading.title, lines: [] };
        } else {
            current.lines.push(line);
        }
    }
    if (current.title || current.lines.some((item) => item.trim())) sections.push(current);
    if (sections.length === 0) sections.push({ title: name, lines: [text] });

    const entries: WorldBookEntry[] = [];
    let order = 0;
    for (const section of sections) {
        const body = section.lines.join("\n").trim();
        const chunks = body ? splitLongBody(body) : [""];
        chunks.forEach((chunk, chunkIndex) => {
            const title = section.title || (entries.length === 0 ? name : "");
            const content = section.title && chunks.length === 1 && !chunk.startsWith(section.title)
                ? `${section.title}\n${chunk}`.trim()
                : (chunk || section.title);
            const key = section.title ? cleanKey(section.title) : "";
            entries.push({
                uid: `wb-entry-${Date.now()}-${order}`,
                key: chunks.length > 1 && chunkIndex > 0 ? `${key}${key ? "," : ""}${chunkIndex + 1}` : key,
                content,
                comment: title ? (chunks.length > 1 ? `${title}（${chunkIndex + 1}）` : title) : `段落 ${order + 1}`,
                use_regex: false,
                disable: false,
                constant: true,
                position: "before_char",
                depth: 4,
                probability: 100,
                useProbability: false,
                role: 0,
                insertion_order: order,
            });
            order += 1;
        });
    }
    book.entries = entries;
    book.description = `从 ${fileName} 自动解析，共 ${entries.length} 条`;
    book.updatedAt = Date.now();
    return book;
}
