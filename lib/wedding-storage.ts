// lib/wedding-storage.ts
// 婚嫁档案持久化：按角色 id 存一条 WeddingRecord，走 kv-db（IndexedDB 缓存 + localStorage 迁移）。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { WeddingRecord, WeddingStatus } from "./wedding-types";

export const WEDDING_STORAGE_KEY = "ai_phone_wedding_v1";
export const WEDDING_PREFS_KEY = "ai_phone_wedding_prefs_v1";
registerKvMigration(WEDDING_STORAGE_KEY);
registerKvMigration(WEDDING_PREFS_KEY);

export const WEDDING_UPDATED_EVENT = "wedding-updated";

type WeddingStore = {
    records: WeddingRecord[];
};

const ACTIVE_STATUSES: WeddingStatus[] = ["courting", "date_set", "licensed", "married", "divorce_pending"];

export function isActiveWeddingStatus(status: WeddingStatus): boolean {
    return ACTIVE_STATUSES.includes(status);
}

function loadStore(): WeddingStore {
    if (typeof window === "undefined") return { records: [] };
    try {
        const raw = kvGet(WEDDING_STORAGE_KEY);
        if (!raw) return { records: [] };
        const parsed = JSON.parse(raw) as Partial<WeddingStore>;
        return { records: Array.isArray(parsed.records) ? parsed.records : [] };
    } catch {
        return { records: [] };
    }
}

function saveStore(store: WeddingStore): void {
    if (typeof window === "undefined") return;
    kvSet(WEDDING_STORAGE_KEY, JSON.stringify(store));
}

export function dispatchWeddingUpdated(): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(WEDDING_UPDATED_EVENT));
}

export function loadWeddingRecords(): WeddingRecord[] {
    return loadStore().records;
}

export function loadWeddingRecord(characterId: string): WeddingRecord | null {
    return loadStore().records.find(record => record.charId === characterId) || null;
}

export function saveWeddingRecord(record: WeddingRecord, options?: { silent?: boolean }): WeddingRecord {
    const store = loadStore();
    const next: WeddingRecord = { ...record, updatedAt: Date.now() };
    const index = store.records.findIndex(entry => entry.charId === next.charId);
    if (index >= 0) store.records[index] = next;
    else store.records.push(next);
    saveStore(store);
    if (!options?.silent) dispatchWeddingUpdated();
    return next;
}

export function deleteWeddingRecord(characterId: string): void {
    const store = loadStore();
    const next = store.records.filter(record => record.charId !== characterId);
    if (next.length === store.records.length) return;
    saveStore({ records: next });
    dispatchWeddingUpdated();
}

/** 找到 user 当前唯一进行中的婚姻（可排除某个角色） */
export function findActiveWeddingRecord(excludeCharacterId?: string): WeddingRecord | null {
    return loadStore().records.find(
        record => record.charId !== excludeCharacterId && isActiveWeddingStatus(record.status),
    ) || null;
}

/** 所有已离婚（且当前没有新档案）的过往婚档里查找……直接返回全部档案即可 */
export function loadAllWeddingRecordsSnapshot(): WeddingRecord[] {
    return loadStore().records;
}

export type WeddingPrefs = {
    fastMode: boolean;
    lastCharacterId?: string;
};

export function loadWeddingPrefs(): WeddingPrefs {
    if (typeof window === "undefined") return { fastMode: false };
    try {
        const raw = kvGet(WEDDING_PREFS_KEY);
        if (!raw) return { fastMode: false };
        const parsed = JSON.parse(raw) as Partial<WeddingPrefs>;
        return {
            fastMode: parsed.fastMode === true,
            lastCharacterId: typeof parsed.lastCharacterId === "string" && parsed.lastCharacterId
                ? parsed.lastCharacterId
                : undefined,
        };
    } catch {
        return { fastMode: false };
    }
}

export function saveWeddingPrefs(prefs: WeddingPrefs): void {
    if (typeof window === "undefined") return;
    kvSet(WEDDING_PREFS_KEY, JSON.stringify({
        fastMode: prefs.fastMode === true,
        lastCharacterId: prefs.lastCharacterId || undefined,
    }));
}

export function updateWeddingPrefs(partial: Partial<WeddingPrefs>): WeddingPrefs {
    const next: WeddingPrefs = { ...loadWeddingPrefs(), ...partial };
    saveWeddingPrefs(next);
    return next;
}
