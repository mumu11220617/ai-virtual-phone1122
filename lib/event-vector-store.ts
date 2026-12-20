// lib/event-vector-store.ts
// 事件级向量记忆：把短期记忆时间线（每轮总结 / 各来源事件）向量化存入 IndexedDB，
// 聊天时按语义召回「更早的相关回忆」（不依赖时间窗，细节保留在事件原文里）。
// 纯本地检索；向量由 embedding API 生成（批量 + 冷却 + 上限，避免刷额度）。

import type { MemoryConfig } from "./memory-types";
import { loadMemoryConfig } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { cosineSimilarity, generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { loadNativeTimeline, filterTimelineByAllowedSources, type NativeTimelineEntry } from "./short-term-assembler";
import { openIndexedDbAtLeast } from "./idb-open";

const DB_NAME = "ai_phone_event_vectors_v1";
const DB_VERSION = 1;
const STORE_NAME = "event_vectors";

/** 每个角色最多保留多少条事件向量 */
const MAX_VECTORS_PER_CHARACTER = 800;
/** 每次同步最多新索引多少条事件（避免一次爆额度/超时） */
const MAX_INDEX_PER_SYNC = 12;
/** 同一角色两次同步的最小间隔 */
const SYNC_COOLDOWN_MS = 20_000;
/** 单条事件送 embedding 的最大字数 */
const EMBED_TEXT_LIMIT = 400;

export type EventVectorRecord = {
    id: string;            // `${characterId}::${entryId}`
    characterId: string;
    entryId: string;
    timestamp: string;
    sourceApp: string;
    content: string;
    embedding: number[];
    createdAt: number;
};

function hasBrowserApi(): boolean {
    return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

async function openDb(): Promise<IDBDatabase | null> {
    if (!hasBrowserApi()) return null;
    try {
        return await openIndexedDbAtLeast(DB_NAME, DB_VERSION, (db, _oldVersion, tx) => {
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
                store.createIndex("by_character", "characterId", { unique: false });
            } else if (tx) {
                const store = tx.objectStore(STORE_NAME);
                if (!store.indexNames.contains("by_character")) {
                    store.createIndex("by_character", "characterId", { unique: false });
                }
            }
        });
    } catch (err) {
        console.warn("[EventVectors] open db failed:", err);
        return null;
    }
}

function runRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function loadEventVectors(characterId: string): Promise<EventVectorRecord[]> {
    const db = await openDb();
    if (!db) return [];
    try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const idx = tx.objectStore(STORE_NAME).index("by_character");
        const rows = await runRequest(idx.getAll(characterId)) as EventVectorRecord[];
        return Array.isArray(rows) ? rows : [];
    } catch (err) {
        console.warn("[EventVectors] load failed:", err);
        return [];
    } finally {
        db.close();
    }
}

export async function saveEventVectors(records: EventVectorRecord[]): Promise<void> {
    if (records.length === 0) return;
    const db = await openDb();
    if (!db) return;
    try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        for (const record of records) store.put(record);
        await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    } catch (err) {
        console.warn("[EventVectors] save failed:", err);
    } finally {
        db.close();
    }
}

export async function deleteEventVectors(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await openDb();
    if (!db) return;
    try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        for (const id of ids) store.delete(id);
        await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    } catch (err) {
        console.warn("[EventVectors] delete failed:", err);
    } finally {
        db.close();
    }
}

// ── Sync ──

const lastSyncAtByCharacter = new Map<string, number>();
const syncingCharacters = new Set<string>();

function shouldSkipTimelineEntry(entry: NativeTimelineEntry): boolean {
    const content = (entry.content || "").trim();
    if (content.length < 10) return true;
    // 系统提示类 / 纯状态行不进向量库
    if (/^\[.*(状态|系统)/.test(content)) return true;
    return false;
}

/**
 * 把新出现的事件批量向量化入库（fire-and-forget 调用即可）。
 * 有冷却时间 / 每次条数上限 / 每角色总条数上限。
 */
export async function syncEventVectorsForCharacter(characterId: string): Promise<number> {
    if (!characterId || !hasBrowserApi()) return 0;
    if (syncingCharacters.has(characterId)) return 0;
    const last = lastSyncAtByCharacter.get(characterId) || 0;
    if (Date.now() - last < SYNC_COOLDOWN_MS) return 0;

    const config = loadMemoryConfig();
    if (config.vectorRecallEnabled === false) return 0;
    const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
    if (!embeddingApiConfig || !resolveEmbeddingModel(embeddingApiConfig)) return 0;

    syncingCharacters.add(characterId);
    lastSyncAtByCharacter.set(characterId, Date.now());
    try {
        let timeline = loadNativeTimeline(characterId);
        timeline = filterTimelineByAllowedSources(timeline, config.shortTermAllowedSources);
        if (timeline.length === 0) return 0;

        const existing = await loadEventVectors(characterId);
        const indexedIds = new Set(existing.map(record => record.entryId));

        const pending = timeline
            .filter(entry => !shouldSkipTimelineEntry(entry) && !indexedIds.has(entry.id))
            .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")))
            .slice(-MAX_INDEX_PER_SYNC);
        if (pending.length === 0) return 0;

        const texts = pending.map(entry => (entry.content || "").trim().slice(0, EMBED_TEXT_LIMIT));
        const vectors = await generateEmbeddings(texts, embeddingApiConfig);

        const now = Date.now();
        const records: EventVectorRecord[] = [];
        pending.forEach((entry, index) => {
            const embedding = vectors[index];
            if (!embedding || embedding.length === 0) return;
            records.push({
                id: `${characterId}::${entry.id}`,
                characterId,
                entryId: entry.id,
                timestamp: entry.timestamp || new Date(now).toISOString(),
                sourceApp: entry.sourceApp,
                content: texts[index],
                embedding,
                createdAt: now,
            });
        });
        if (records.length === 0) return 0;

        await saveEventVectors(records);

        // 超过上限时删掉最旧的
        const total = existing.length + records.length;
        if (total > MAX_VECTORS_PER_CHARACTER) {
            const all = [...existing, ...records]
                .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")));
            const excess = all.slice(0, total - MAX_VECTORS_PER_CHARACTER);
            await deleteEventVectors(excess.map(record => record.id));
        }
        return records.length;
    } catch (err) {
        console.warn("[EventVectors] sync failed:", err);
        return 0;
    } finally {
        syncingCharacters.delete(characterId);
    }
}

// ── Recall ──

export type RecalledEvent = {
    content: string;
    timestamp: string;
    sourceApp: string;
    score: number;
};

export type EventRecallOptions = {
    /** 最多返回几条 */
    topK?: number;
    /** 相似度下限（低于这个不要） */
    minScore?: number;
    /** 最近多少条事件视为「已在近期上下文里」，不参与召回（避免重复） */
    excludeNewestCount?: number;
};

/**
 * 按语义从事件向量库里召回「更早的相关回忆」。
 * 需要调用方已经算好 queryEmbedding（和长期记忆的 query embedding 复用同一次调用）。
 */
export async function recallRelevantEvents(
    characterId: string,
    queryEmbedding: number[] | null | undefined,
    options?: EventRecallOptions,
): Promise<RecalledEvent[]> {
    if (!characterId || !queryEmbedding || queryEmbedding.length === 0) return [];

    const records = await loadEventVectors(characterId);
    if (records.length === 0) return [];

    const topK = options?.topK ?? 4;
    const minScore = options?.minScore ?? 0.35;
    const excludeNewestCount = options?.excludeNewestCount ?? 24;

    const sortedByTime = [...records].sort((a, b) =>
        String(a.timestamp || "").localeCompare(String(b.timestamp || "")),
    );
    const recentIds = new Set(
        sortedByTime.slice(Math.max(0, sortedByTime.length - excludeNewestCount)).map(record => record.id),
    );

    const candidates = sortedByTime.filter(record => !recentIds.has(record.id));
    if (candidates.length === 0) return [];

    const scored = candidates
        .map(record => ({
            record,
            score: cosineSimilarity(queryEmbedding, record.embedding),
        }))
        .filter(item => item.score >= minScore)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

    // 输出按时间升序（自然阅读顺序）
    return scored
        .sort((a, b) => String(a.record.timestamp || "").localeCompare(String(b.record.timestamp || "")))
        .map(item => ({
            content: item.record.content,
            timestamp: item.record.timestamp,
            sourceApp: item.record.sourceApp,
            score: item.score,
        }));
}

/** 把召回结果格式化成注入 prompt 的段落（没有就返回空串） */
export function formatRecalledEventsBlock(events: RecalledEvent[]): string {
    if (events.length === 0) return "";
    const formatDate = (iso: string) => {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return "";
        return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
    };
    const lines = [
        "【可能相关的旧回忆】（按语义从更早的经历里翻出来的；和当前话题相关就用得上，自然带一句就好，不相关就别硬提）",
        ...events.map(event => `- ${formatDate(event.timestamp)}${formatDate(event.timestamp) ? " " : ""}${event.content}`),
    ];
    return lines.join("\n");
}
