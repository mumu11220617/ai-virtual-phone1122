// lib/mascot-file-extract.ts — 把小卷聊天里用户选的文件读成纯文本，喂给小卷（不落库原始文件）

import { loadPdfjs } from "./reading-parser";

export const MASCOT_DOC_MAX_CHARS = 20000;

export type MascotExtractedDoc = {
    name: string;
    text: string;
    truncated: boolean;
    totalChars: number;
};

const TEXT_EXTS = new Set([
    "txt", "md", "markdown", "json", "csv", "tsv", "html", "htm", "css", "js", "mjs", "ts", "tsx", "jsx",
    "xml", "yaml", "yml", "log", "ini", "conf", "toml", "srt", "vtt", "rtf", "tex", "sql",
]);

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif", "svg"]);

function getExt(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function decodeXmlText(value: string): string {
    return value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
        .replace(/&amp;/g, "&");
}

function tidy(text: string): string {
    return text
        .replace(/\uFEFF/g, "")
        .replace(/\r\n?/g, "\n")
        .replace(/\u0000/g, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

async function readPlainText(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    let text = "";
    try {
        const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
        // 明显是乱码就尝试 GBK（常见的中文 txt）
        if ((utf8.match(/\uFFFD/g) || []).length > Math.max(20, utf8.length * 0.02)) {
            try {
                text = new TextDecoder("gbk").decode(buffer);
            } catch {
                text = utf8;
            }
        } else {
            text = utf8;
        }
    } catch {
        text = await file.text();
    }
    return text;
}

async function readDocx(file: File): Promise<string> {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const documentXml = await zip.file("word/document.xml")?.async("string");
    if (!documentXml) throw new Error("读不到 DOCX 正文（可能不是标准 .docx）");
    return decodeXmlText(
        documentXml
            .replace(/<w:tab\b[^>]*\/>/g, "\t")
            .replace(/<w:br\b[^>]*\/>/g, "\n")
            .replace(/<\/w:p>/g, "\n")
            .replace(/<[^>]+>/g, ""),
    );
}

async function readPdf(file: File): Promise<string> {
    const lib = await loadPdfjs();
    const doc = await lib
        .getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
        .promise;
    const pages: string[] = [];
    const maxPages = Math.min(doc.numPages, 80);
    for (let pageIndex = 1; pageIndex <= maxPages; pageIndex += 1) {
        const page = await doc.getPage(pageIndex);
        const content = await page.getTextContent();
        const text = (content.items || [])
            .map((item: { str?: string }) => item.str || "")
            .join("")
            .trim();
        if (text) pages.push(text);
    }
    try { await doc.destroy?.(); } catch { /* ignore */ }
    if (doc.numPages > maxPages) pages.push(`……（共 ${doc.numPages} 页，后面还有内容没有读完）`);
    return pages.join("\n\n");
}

async function readXlsx(file: File): Promise<string> {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const sharedStrings: string[] = [];
    const sharedXml = await zip.file("xl/sharedStrings.xml")?.async("string");
    if (sharedXml) {
        for (const match of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
            const pieces = [...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlText(m[1]));
            sharedStrings.push(pieces.join(""));
        }
    }
    const sheetNames = Object.keys(zip.files)
        .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
        .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0));
    const out: string[] = [];
    for (const sheetName of sheetNames) {
        const xml = await zip.file(sheetName)?.async("string");
        if (!xml) continue;
        const rows: string[] = [];
        for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
            const cells: string[] = [];
            for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
                const attrs = cellMatch[1] || "";
                const body = cellMatch[2] || "";
                const type = /t="([^"]+)"/.exec(attrs)?.[1] || "";
                if (type === "s") {
                    const idx = Number((/<v>(\d+)<\/v>/.exec(body) || [])[1] || -1);
                    cells.push(sharedStrings[idx] ?? "");
                } else if (type === "inlineStr") {
                    const pieces = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlText(m[1]));
                    cells.push(pieces.join(""));
                } else {
                    const value = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1] || "";
                    cells.push(decodeXmlText(value));
                }
            }
            if (cells.some((cell) => cell.trim())) rows.push(cells.join("\t"));
        }
        if (rows.length) out.push(rows.join("\n"));
    }
    return out.join("\n\n");
}

async function readPptx(file: File): Promise<string> {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slides = Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0));
    const out: string[] = [];
    for (const slide of slides) {
        const xml = await zip.file(slide)?.async("string");
        if (!xml) continue;
        const lines = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXmlText(m[1])).filter(Boolean);
        if (lines.length) out.push(lines.join("\n"));
    }
    return out.join("\n\n");
}

async function readEpub(file: File): Promise<string> {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entries = Object.keys(zip.files)
        .filter((name) => /\.(x?html?)$/i.test(name))
        .sort();
    const out: string[] = [];
    for (const entry of entries.slice(0, 40)) {
        const html = await zip.file(entry)?.async("string");
        if (!html) continue;
        const text = html
            .replace(/<script[\s\S]*?<\/script>/gi, " ")
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<(br|\/p|\/div|\/h[1-6]|\/li)\b[^>]*>/gi, "\n")
            .replace(/<[^>]+>/g, " ");
        const clean = decodeXmlText(text).replace(/[ \t]+/g, " ").trim();
        if (clean) out.push(clean);
    }
    return out.join("\n\n");
}

function readRtf(text: string): string {
    // 极简 RTF 提取：去掉控制字，还原常见转义
    return text
        .replace(/\\par[d]?\b/g, "\n")
        .replace(/\\'[0-9a-fA-F]{2}/g, "")
        .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
        .replace(/[{}]/g, "")
        .replace(/\\\r?\n/g, "\n");
}

export async function extractMascotDocFromFile(
    file: File,
    options?: { maxChars?: number },
): Promise<MascotExtractedDoc> {
    const maxChars = options?.maxChars && options.maxChars > 0 ? options.maxChars : MASCOT_DOC_MAX_CHARS;
    const ext = getExt(file.name);
    if (file.type.startsWith("image/") || IMAGE_EXTS.has(ext)) {
        throw new Error("这是图片，请用相册按钮（📎）发给我");
    }
    let raw = "";
    try {
        if (ext === "docx") {
            raw = await readDocx(file);
        } else if (ext === "pdf") {
            raw = await readPdf(file);
        } else if (ext === "xlsx" || ext === "xlsm") {
            raw = await readXlsx(file);
        } else if (ext === "pptx") {
            raw = await readPptx(file);
        } else if (ext === "epub") {
            raw = await readEpub(file);
        } else if (ext === "doc") {
            throw new Error("旧版 .doc 读不了，请另存为 .docx 或 .txt 再发");
        } else if (ext === "rtf") {
            raw = readRtf(await readPlainText(file));
        } else if (TEXT_EXTS.has(ext) || file.type.startsWith("text/") || file.type === "application/json") {
            raw = await readPlainText(file);
        } else {
            // 不认识的格式：先当文本赌一把，乱码/为空就报错
            const guess = await readPlainText(file);
            const bad = (guess.match(/\uFFFD/g) || []).length;
            if (bad > Math.max(30, guess.length * 0.1)) {
                throw new Error(`暂不支持读取 .${ext || "未知"} 文件`);
            }
            raw = guess;
        }
    } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
    }
    const text = tidy(raw);
    if (!text) throw new Error("这个文件里没有可以读取的文字（可能是扫描件/图片型 PDF）");
    const totalChars = text.length;
    const truncated = totalChars > maxChars;
    return {
        name: file.name,
        text: truncated ? text.slice(0, maxChars) : text,
        truncated,
        totalChars,
    };
}
