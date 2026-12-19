import Dexie from "dexie";

import {
  DEFAULT_EXTRA_WORK_CONFIG,
  type ExtraChapter,
  type ExtraScript,
  type ExtraWork,
  type ExtraWorkConfig,
} from "./extra-types";

/** 番外小剧场本地库（IndexedDB）：作品 works + 章节 chapters */

class ExtraDatabase extends Dexie {
  works!: Dexie.Table<ExtraWork, string>;
  chapters!: Dexie.Table<ExtraChapter, string>;
  scripts!: Dexie.Table<ExtraScript, string>;

  constructor() {
    super("AiPhoneExtraTheatreDB");
    this.version(1).stores({
      works: "id, characterId, updatedAt, createdAt",
      chapters: "id, workId, createdAt",
    });
    // v2：加剧本库
    this.version(2).stores({
      works: "id, characterId, updatedAt, createdAt",
      chapters: "id, workId, createdAt",
      scripts: "id, updatedAt, createdAt",
    });
  }
}

const extraDb = new ExtraDatabase();

let _hydrated = false;
let _worksCache: ExtraWork[] = [];
let _chaptersCache: ExtraChapter[] = [];
let _scriptsCache: ExtraScript[] = [];

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeWorks(works: ExtraWork[]): { items: ExtraWork[]; changed: boolean } {
  const items: ExtraWork[] = [];
  const seen = new Set<string>();
  let changed = false;
  for (const work of works) {
    const id = work.id?.trim();
    const characterId = work.characterId?.trim();
    if (!id || !characterId) { changed = true; continue; }
    if (seen.has(id)) { changed = true; continue; }
    seen.add(id);
    const config: ExtraWorkConfig = { ...DEFAULT_EXTRA_WORK_CONFIG, ...(work.config || {}) };
    if (!work.config || !work.config.wordTier) {
      changed = true;
    }
    items.push({ ...work, id, characterId, config, updatedAt: work.updatedAt || new Date().toISOString() });
  }
  return { items, changed };
}

export async function hydrateExtraStorage(): Promise<void> {
  if (_hydrated || typeof window === "undefined") return;
  const [works, chapters, scripts] = await Promise.all([
    extraDb.works.toArray().catch(() => []),
    extraDb.chapters.toArray().catch(() => []),
    extraDb.scripts.toArray().catch(() => [] as ExtraScript[]),
  ]);
  const normalized = normalizeWorks(works);
  _worksCache = normalized.items;
  _chaptersCache = chapters;
  _scriptsCache = scripts;
  if (normalized.changed) {
    extraDb.works.clear().then(() => extraDb.works.bulkPut(normalized.items)).catch(() => undefined);
  }
  _hydrated = true;
}

export function loadExtraWorks(): ExtraWork[] {
  const normalized = normalizeWorks(_worksCache);
  if (normalized.changed) _worksCache = normalized.items;
  return [..._worksCache].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function loadExtraWork(workId: string): ExtraWork | null {
  return _worksCache.find((work) => work.id === workId) ?? null;
}

export function loadExtraChapters(workId: string): ExtraChapter[] {
  return _chaptersCache
    .filter((chapter) => chapter.workId === workId)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0) || (a.createdAt || "").localeCompare(b.createdAt || ""));
}

export function createExtraWork(characterId: string, title: string, config?: Partial<ExtraWorkConfig>): ExtraWork {
  const now = new Date().toISOString();
  const work: ExtraWork = {
    id: generateId("extra_work"),
    characterId,
    title: title.trim() || "未命名番外",
    createdAt: now,
    updatedAt: now,
    config: { ...DEFAULT_EXTRA_WORK_CONFIG, ...(config || {}) },
  };
  _worksCache.unshift(work);
  extraDb.works.put(work).catch(() => undefined);
  return work;
}

export function updateExtraWork(workId: string, patch: Partial<ExtraWork>): ExtraWork | null {
  const idx = _worksCache.findIndex((work) => work.id === workId);
  if (idx === -1) return null;
  const next: ExtraWork = {
    ..._worksCache[idx],
    ...patch,
    config: { ..._worksCache[idx].config, ...(patch.config || {}) },
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };
  _worksCache[idx] = next;
  extraDb.works.put(next).catch(() => undefined);
  return next;
}

export function deleteExtraWork(workId: string): void {
  _worksCache = _worksCache.filter((work) => work.id !== workId);
  extraDb.works.delete(workId).catch(() => undefined);
  const ids = _chaptersCache.filter((chapter) => chapter.workId === workId).map((chapter) => chapter.id);
  if (ids.length > 0) {
    _chaptersCache = _chaptersCache.filter((chapter) => chapter.workId !== workId);
    extraDb.chapters.bulkDelete(ids).catch(() => undefined);
  }
}

export function addExtraChapter(
  workId: string,
  input: { requirement: string; content: string; model?: string }
): ExtraChapter {
  const existing = loadExtraChapters(workId);
  const nextIndex = existing.length > 0 ? Math.max(...existing.map((chapter) => chapter.index ?? 0)) + 1 : 1;
  const chapter: ExtraChapter = {
    id: generateId("extra_ch"),
    workId,
    index: nextIndex,
    requirement: input.requirement,
    content: input.content,
    model: input.model,
    createdAt: new Date().toISOString(),
  };
  _chaptersCache.push(chapter);
  extraDb.chapters.put(chapter).catch(() => undefined);
  updateExtraWork(workId, { updatedAt: chapter.createdAt });
  return chapter;
}

export function updateExtraChapter(chapterId: string, patch: Partial<ExtraChapter>): ExtraChapter | null {
  const idx = _chaptersCache.findIndex((chapter) => chapter.id === chapterId);
  if (idx === -1) return null;
  const next: ExtraChapter = { ..._chaptersCache[idx], ...patch };
  _chaptersCache[idx] = next;
  extraDb.chapters.put(next).catch(() => undefined);
  return next;
}

export function deleteExtraChapter(chapterId: string): void {
  _chaptersCache = _chaptersCache.filter((chapter) => chapter.id !== chapterId);
  extraDb.chapters.delete(chapterId).catch(() => undefined);
}

// ── 剧本库 ──

export function loadExtraScripts(): ExtraScript[] {
  return [..._scriptsCache].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function createExtraScript(input: { title: string; content: string; tags?: string[] }): ExtraScript {
  const now = new Date().toISOString();
  const script: ExtraScript = {
    id: generateId("extra_script"),
    title: input.title.trim() || "未命名剧本",
    content: input.content,
    tags: input.tags,
    createdAt: now,
    updatedAt: now,
  };
  _scriptsCache.unshift(script);
  extraDb.scripts.put(script).catch(() => undefined);
  return script;
}

export function updateExtraScript(scriptId: string, patch: Partial<ExtraScript>): ExtraScript | null {
  const idx = _scriptsCache.findIndex((script) => script.id === scriptId);
  if (idx === -1) return null;
  const next: ExtraScript = { ..._scriptsCache[idx], ...patch, updatedAt: patch.updatedAt ?? new Date().toISOString() };
  _scriptsCache[idx] = next;
  extraDb.scripts.put(next).catch(() => undefined);
  return next;
}

export function deleteExtraScript(scriptId: string): void {
  _scriptsCache = _scriptsCache.filter((script) => script.id !== scriptId);
  extraDb.scripts.delete(scriptId).catch(() => undefined);
}


// ── 导出 / 导入（完整备份用）──

export type ExtraLibrarySnapshot = {
  works: ExtraWork[];
  chapters: ExtraChapter[];
  scripts: ExtraScript[];
};

export function exportExtraLibrary(): ExtraLibrarySnapshot {
  return {
    works: _worksCache.map((work) => ({ ...work, config: { ...work.config } })),
    chapters: _chaptersCache.map((chapter) => ({ ...chapter })),
    scripts: _scriptsCache.map((script) => ({ ...script })),
  };
}

/** 导入一份快照：overwrite=true 先清空现有资料再写入；否则按 id 合并（同 id 保留现有） */
export function importExtraLibrary(
  snapshot: Partial<ExtraLibrarySnapshot>,
  options?: { overwrite?: boolean }
): { works: number; chapters: number; scripts: number } {
  const overwrite = Boolean(options?.overwrite);
  const incomingWorks = normalizeWorks(Array.isArray(snapshot.works) ? snapshot.works : []).items;
  const incomingChapters = (Array.isArray(snapshot.chapters) ? snapshot.chapters : []).filter(
    (chapter) => chapter && chapter.id && chapter.workId
  );
  const incomingScripts = (Array.isArray(snapshot.scripts) ? snapshot.scripts : []).filter(
    (script) => script && script.id && typeof script.content === "string"
  );

  if (overwrite) {
    _worksCache = [];
    _chaptersCache = [];
    _scriptsCache = [];
    extraDb.works.clear().catch(() => undefined);
    extraDb.chapters.clear().catch(() => undefined);
    extraDb.scripts.clear().catch(() => undefined);
  }

  let worksAdded = 0;
  const workIds = new Set(_worksCache.map((work) => work.id));
  for (const work of incomingWorks) {
    if (workIds.has(work.id)) continue;
    workIds.add(work.id);
    _worksCache.unshift(work);
    worksAdded += 1;
  }

  let chaptersAdded = 0;
  const chapterIds = new Set(_chaptersCache.map((chapter) => chapter.id));
  for (const chapter of incomingChapters) {
    if (chapterIds.has(chapter.id)) continue;
    chapterIds.add(chapter.id);
    _chaptersCache.push(chapter);
    chaptersAdded += 1;
  }

  let scriptsAdded = 0;
  const scriptIds = new Set(_scriptsCache.map((script) => script.id));
  for (const script of incomingScripts) {
    if (scriptIds.has(script.id)) continue;
    scriptIds.add(script.id);
    _scriptsCache.unshift({
      ...script,
      title: script.title || "未命名剧本",
      createdAt: script.createdAt || new Date().toISOString(),
      updatedAt: script.updatedAt || new Date().toISOString(),
    });
    scriptsAdded += 1;
  }

  const pending: Promise<unknown>[] = [];
  if (worksAdded > 0) pending.push(extraDb.works.bulkPut(_worksCache.filter((work) => workIds.has(work.id))));
  if (chaptersAdded > 0) pending.push(extraDb.chapters.bulkPut(_chaptersCache));
  if (scriptsAdded > 0) pending.push(extraDb.scripts.bulkPut(_scriptsCache));
  void Promise.all(pending).catch(() => undefined);

  return { works: worksAdded, chapters: chaptersAdded, scripts: scriptsAdded };
}
