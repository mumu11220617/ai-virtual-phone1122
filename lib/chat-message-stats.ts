// lib/chat-message-stats.ts
// 聊天条数统计：只记条数，不记内容。
// - 线上：聊天里存的消息条数
// - 线下：线下模式里存的线下轮数
// 累计值存在 KV 里，只增不减（删掉聊天记录不会把「曾经聊了多少条」抹掉），
// 同时每次读取都会用当前实际条数兜底补高，旧数据也能被算进去。

import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { loadChatOfflineTurns } from "./chat-offline-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const CHAT_MESSAGE_TOTALS_KEY = "ai_phone_chat_message_totals";
registerKvMigration(CHAT_MESSAGE_TOTALS_KEY);

export type ChatMessageTotals = {
    online: number;
    offline: number;
    updatedAt: string;
};

function normalizeCount(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : 0;
}

function normalizeTotals(value: unknown): ChatMessageTotals | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Partial<ChatMessageTotals>;
    return {
        online: normalizeCount(item.online),
        offline: normalizeCount(item.offline),
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
    };
}

/** 单个会话的条数：线上 = 消息条数，线下 = 线下轮数 */
export function getSessionChatCounts(sessionId: string): { online: number; offline: number } {
    let online = 0;
    let offline = 0;
    try { online = loadChatMessages(sessionId).length; } catch { online = 0; }
    try { offline = loadChatOfflineTurns(sessionId).length; } catch { offline = 0; }
    return { online, offline };
}

/** 当前所有会话里实际存着的条数之和 */
export function computeLiveChatMessageTotals(): { online: number; offline: number } {
    let online = 0;
    let offline = 0;
    try {
        for (const session of loadChatSessions()) {
            const counts = getSessionChatCounts(session.id);
            online += counts.online;
            offline += counts.offline;
        }
    } catch { /* ignore */ }
    return { online, offline };
}

/** 累计总条数（只记条数，只增不减） */
export function loadChatMessageTotals(): ChatMessageTotals {
    let stored: ChatMessageTotals | null = null;
    try {
        const raw = kvGet(CHAT_MESSAGE_TOTALS_KEY);
        stored = raw ? normalizeTotals(JSON.parse(raw) as unknown) : null;
    } catch {
        stored = null;
    }
    const live = computeLiveChatMessageTotals();
    const online = Math.max(stored?.online ?? 0, live.online);
    const offline = Math.max(stored?.offline ?? 0, live.offline);
    const changed = !stored || stored.online !== online || stored.offline !== offline;
    const next: ChatMessageTotals = {
        online,
        offline,
        updatedAt: changed || !stored?.updatedAt ? new Date().toISOString() : stored.updatedAt,
    };
    if (changed) {
        try { kvSet(CHAT_MESSAGE_TOTALS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    }
    return next;
}
