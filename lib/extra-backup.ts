import JSZip from "jszip";

import { exportExtraLibrary, type ExtraLibrarySnapshot } from "./extra-storage";
import { loadExtraChapters, loadExtraWorks } from "./extra-storage";
import type { ExtraChapter, ExtraWork } from "./extra-types";

/** 番外小剧场 · 备份与导出（完整 ZIP 备份 / 恢复；按分类导出阅读 HTML） */

export const EXTRA_BACKUP_FORMAT = "float-extra-theatre-backup";
export const EXTRA_BACKUP_VERSION = 1;

export type ExtraBackupManifest = {
  format: string;
  version: number;
  exportedAt: string;
  works: number;
  chapters: number;
  scripts: number;
};

export type ExtraBackupFile = {
  manifest: ExtraBackupManifest | null;
  snapshot: Partial<ExtraLibrarySnapshot>;
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function backupTimestamp(date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/** 打一个完整备份 ZIP：manifest.json + data.json */
export async function buildExtraBackupZip(): Promise<{ blob: Blob; filename: string; manifest: ExtraBackupManifest }> {
  const snapshot = exportExtraLibrary();
  const manifest: ExtraBackupManifest = {
    format: EXTRA_BACKUP_FORMAT,
    version: EXTRA_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    works: snapshot.works.length,
    chapters: snapshot.chapters.length,
    scripts: snapshot.scripts.length,
  };
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("data.json", JSON.stringify(snapshot));
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { blob, filename: `float-extra-backup-${backupTimestamp()}.zip`, manifest };
}

/** 读取用户选的备份文件（ZIP 或旧式 JSON），解析出快照 */
export async function readExtraBackupFile(file: File): Promise<ExtraBackupFile> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".json")) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Partial<ExtraLibrarySnapshot> & { format?: string };
    const snapshot: Partial<ExtraLibrarySnapshot> = {
      works: parsed.works,
      chapters: parsed.chapters,
      scripts: parsed.scripts,
    };
    if (!snapshot.works && !snapshot.chapters && !snapshot.scripts) {
      throw new Error("这个 JSON 不像番外小剧场的备份。");
    }
    return {
      manifest: {
        format: parsed.format || "json",
        version: 0,
        exportedAt: "",
        works: (snapshot.works || []).length,
        chapters: (snapshot.chapters || []).length,
        scripts: (snapshot.scripts || []).length,
      },
      snapshot,
    };
  }

  const zip = await JSZip.loadAsync(file);
  let manifest: ExtraBackupManifest | null = null;
  const manifestFile = zip.file("manifest.json");
  if (manifestFile) {
    try {
      const parsed = JSON.parse(await manifestFile.async("string")) as ExtraBackupManifest;
      if (parsed?.format === EXTRA_BACKUP_FORMAT) manifest = parsed;
  } catch { /* 忽略坏 manifest */ }
  }
  const dataFile = zip.file("data.json");
  if (!dataFile) throw new Error("备份里缺少 data.json，这不是番外小剧场的备份。");
  const snapshot = JSON.parse(await dataFile.async("string")) as Partial<ExtraLibrarySnapshot>;
  if (!snapshot.works && !snapshot.chapters && !snapshot.scripts) {
    throw new Error("备份内容为空或格式不对。");
  }
  return { manifest, snapshot };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 把某个分类（传 "all" 就是全部）的番外拼成一份可以离线阅读的 HTML */
export function buildCategoryReadingHtml(
  works: ExtraWork[],
  category: string,
  characterName: (id: string) => string
): { html: string; filename: string; count: number } {
  const list = category === "all" ? works : works.filter((work) => (work.category || "") === category);
  const chaptersByWork = new Map<string, ExtraChapter[]>();
  for (const work of list) chaptersByWork.set(work.id, loadExtraChapters(work.id));

  const totalChapters = list.reduce((sum, work) => sum + (chaptersByWork.get(work.id)?.length || 0), 0);
  const title = category === "all" ? "番外小剧场 · 全部番外" : `番外小剧场 · ${category}`;

  const worksHtml = list.map((work) => {
    const chapters = chaptersByWork.get(work.id) || [];
    const chapterHtml = chapters.map((chapter) => `
      <section class="chapter">
        <h3>第 ${chapter.index} 节</h3>
        ${chapter.requirement ? `<div class="req">要求：${escapeHtml(chapter.requirement)}</div>` : ""}
        <div class="content">${escapeHtml(chapter.content)}</div>
      </section>`).join("");
    return `
    <article class="work">
      <h2>${escapeHtml(work.title)}</h2>
      <div class="meta">${escapeHtml(characterName(work.characterId))} · ${chapters.length} 节${work.category ? ` · ${escapeHtml(work.category)}` : ""}${(work.tags || []).length > 0 ? ` · ${(work.tags || []).map((tag) => `#${escapeHtml(tag)}`).join(" ")}` : ""}</div>
      ${chapterHtml || `<p class="empty">（这篇还没有内容）</p>`}
    </article>`;
  }).join("\n");

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; background: #f5f2ec; color: #3a3b3c; font-family: "Noto Serif SC", "Songti SC", Georgia, serif; }
  main { max-width: 680px; margin: 0 auto; padding: 28px 18px 60px; }
  h1 { font-size: 22px; text-align: center; margin: 8px 0 22px; color: #2c3440; }
  .work { background: #fff; border-radius: 14px; padding: 18px 18px 8px; margin-bottom: 22px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); }
  .work h2 { font-size: 19px; margin: 0 0 4px; color: #2c3440; }
  .meta { font-size: 12px; color: #9a9a9a; margin-bottom: 10px; }
  .chapter { border-top: 1px dashed #e5e0d8; padding: 12px 0 8px; }
  .chapter h3 { font-size: 13px; color: #8b6f52; margin: 0 0 6px; font-weight: 600; }
  .req { font-size: 12px; color: #9a9a9a; background: #f6f4f0; border-radius: 8px; padding: 6px 10px; margin-bottom: 8px; white-space: pre-wrap; }
  .content { font-size: 15px; line-height: 2; white-space: pre-wrap; word-break: break-word; }
  .empty { color: #aaa; font-size: 13px; }
  footer { text-align: center; font-size: 11px; color: #aaa; margin-top: 12px; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  ${worksHtml || `<p class="empty">这个分类下还没有番外。</p>`}
  <footer>导出于 ${escapeHtml(backupTimestamp())} · 共 ${list.length} 篇 / ${totalChapters} 节</footer>
</main>
</body>
</html>`;

  const safeCategory = category === "all" ? "全部番外" : category.replace(/[\\/:*?"<>|]/g, "_");
  return { html, filename: `番外-${safeCategory}-${backupTimestamp()}.html`, count: list.length };
}

/** 分类清单（含「全部」） */
export function listExtraCategories(): string[] {
  return Array.from(new Set(loadExtraWorks().map((work) => (work.category || "").trim()).filter(Boolean))) as string[];
}
