// 实时感知用到的热点快照缓存（代替糯米机 IndexedDB 的 DB 适配层）
import { kvGet, kvSet } from '../kv-db';

const PREFIX = 'ai_phone_realtime_hotnews_v1:';
const LATEST_KEY = 'ai_phone_realtime_hotnews_latest_v1';

export type HotNewsSnapshot = {
    id: string; date: string; slot: number | string; slotLabel?: string;
    items: any[]; platforms?: string[]; fetchedAt: number;
};

export const DB = {
    getHotNewsSnapshot: async (id: string): Promise<HotNewsSnapshot | null> => {
        try { const raw = kvGet(PREFIX + id); return raw ? JSON.parse(raw) : null; } catch { return null; }
    },
    saveHotNewsSnapshot: async (snap: HotNewsSnapshot): Promise<void> => {
        try {
            kvSet(PREFIX + snap.id, JSON.stringify(snap));
            kvSet(LATEST_KEY, JSON.stringify(snap));
        } catch { /* ignore */ }
    },
    getLatestHotNewsSnapshot: async (): Promise<HotNewsSnapshot | null> => {
        try { const raw = kvGet(LATEST_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
    },
    pruneHotNewsSnapshots: async (_keep: number): Promise<void> => { /* kv 空间充足，不主动清理 */ },
};
