import Dexie from "dexie";

import {
  DEFAULT_EXTRA_WORK_CONFIG,
  type ExtraChapter,
  type ExtraWork,
  type ExtraWorkConfig,
} from "./extra-types";

/** 番外小剧场本地库（IndexedDB）：作品 works + 章节 chapters */

class ExtraDatabase extends Dexie {
  works!: Dexie.Table<ExtraWork, string>;
  chapters!: Dexie.Table<ExtraChapter, string>;

  constructor() {
    super("AiPhoneExtraTheatreDB");
    this.version(1).stores({
      works: "id, characterId, updatedAt, createdAt",
      chapters: "id, workId, createdAt",
    });
  }
}

const extraDb = new ExtraDatabase();

let _hydrated = false;
let _worksCache: ExtraWork[] = [];
let _chaptersCache: ExtraChapter[] = [];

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
  const [works, chapters] = await Promise.all([
    extraDb.works.toArray().catch(() => []),
    extraDb.chapters.toArray().catch(() => []),
  ]);
  const normalized = normalizeWorks(works);
  _worksCache = normalized.items;
  _chaptersCache = chapters;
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
