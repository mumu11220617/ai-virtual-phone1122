// 自由活动 App 数据存储（替代糯米机 DB.xhsActivities / xhsOwnedPosts）
import { kvGet, kvSet, registerKvMigration } from '../kv-db';
import type { XhsActivityRecord, XhsOwnedPost } from './xhsFreeRoamTypes';

const ACTIVITIES_KEY = 'ai_phone_xhs_activities_v1';
const OWNED_POSTS_KEY = 'ai_phone_xhs_owned_posts_v1';
registerKvMigration(ACTIVITIES_KEY);
registerKvMigration(OWNED_POSTS_KEY);

type ActivityStore = Record<string, XhsActivityRecord[]>;
type OwnedPostStore = XhsOwnedPost[];

function readActivities(): ActivityStore {
    if (typeof window === 'undefined') return {};
    try { const raw = kvGet(ACTIVITIES_KEY); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
function writeActivities(store: ActivityStore) {
    if (typeof window === 'undefined') return;
    try { kvSet(ACTIVITIES_KEY, JSON.stringify(store)); } catch { /* ignore */ }
}
function readOwnedPosts(): OwnedPostStore {
    if (typeof window === 'undefined') return [];
    try { const raw = kvGet(OWNED_POSTS_KEY); const p = raw ? JSON.parse(raw) : []; return Array.isArray(p) ? p : []; } catch { return []; }
}
function writeOwnedPosts(posts: OwnedPostStore) {
    if (typeof window === 'undefined') return;
    try { kvSet(OWNED_POSTS_KEY, JSON.stringify(posts)); } catch { /* ignore */ }
}

export const XhsFreeRoamDB = {
    saveXhsActivity: async (activity: XhsActivityRecord): Promise<void> => {
        const store = readActivities();
        const list = store[activity.characterId] || [];
        store[activity.characterId] = [...list, activity];
        writeActivities(store);
    },
    getXhsActivities: async (characterId: string, limit?: number): Promise<XhsActivityRecord[]> => {
        const list = readActivities()[characterId] || [];
        const sorted = [...list].sort((a, b) => b.timestamp - a.timestamp);
        return typeof limit === 'number' ? sorted.slice(0, limit) : sorted;
    },
    deleteXhsActivity: async (id: string): Promise<void> => {
        const store = readActivities();
        for (const key of Object.keys(store)) {
            store[key] = store[key].filter(a => a.id !== id);
        }
        writeActivities(store);
    },
    clearXhsActivities: async (characterId: string): Promise<void> => {
        const store = readActivities();
        delete store[characterId];
        writeActivities(store);
    },
    saveXhsOwnedPost: async (post: XhsOwnedPost): Promise<void> => {
        const posts = readOwnedPosts();
        const idx = posts.findIndex(p => p.id === post.id);
        if (idx >= 0) posts[idx] = post; else posts.push(post);
        writeOwnedPosts(posts);
    },
    getXhsOwnedPosts: async (characterId: string): Promise<XhsOwnedPost[]> =>
        readOwnedPosts().filter(p => p.characterId === characterId).sort((a, b) => b.publishedAt - a.publishedAt),
    getAllXhsOwnedPosts: async (): Promise<XhsOwnedPost[]> => readOwnedPosts(),
};
