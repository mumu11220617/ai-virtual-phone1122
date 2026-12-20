// lib/memory-service.ts
// High-level memory orchestration: retrieve long-term memories for prompt injection.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { loadMemoryEntriesByType } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { selectMemoriesForPrompt } from "./memory-ranking";
import { estimateTokens } from "./token-counter";

/**
 * Retrieve relevant long-term memories for prompt injection.
 * Strategy:
 *   1. Total tokens <= longTermTokenBudget → return all
 *   2. Over budget + embedding API configured → vector-rank, fill until budget
 *   3. Over budget + no embedding → time-sorted (newest first), fill until budget
 * Embedding API is resolved from auxiliary binding (global, not per-character).
 */
/**
 * 计算检索用 query embedding（向量召回开启 + 已绑定可用向量模型时）。
 * 失败/超时返回 null，调用方退回关键词打分。
 * chat-engine 一次算好，长期记忆检索 & 事件级向量召回共用。
 */
export async function resolveQueryEmbeddingForPrompt(
    query: string,
    config: MemoryConfig,
): Promise<number[] | null> {
    if (config.vectorRecallEnabled === false) return null;
    if (!query || !query.trim()) return null;
    const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
    if (!embeddingApiConfig) return null;
    if (!resolveEmbeddingModel(embeddingApiConfig)) return null;
    try {
        return await Promise.race([
            generateEmbedding(query, embeddingApiConfig).catch(() => null),
            new Promise<null>(resolve => setTimeout(() => resolve(null), 6000)),
        ]);
    } catch {
        return null;
    }
}

export async function retrieveMemoriesForPrompt(
    characterId: string,
    currentContext: string,
    config: MemoryConfig,
    queryEmbeddingOverride?: number[] | null,
): Promise<MemoryEntry[]> {
    const longTermEntries = await loadMemoryEntriesByType(characterId, "long_term");
    if (longTermEntries.length === 0 || !currentContext.trim()) return [];

    const budget = config.longTermTokenBudget;
    const now = Date.now();

    // Calculate total tokens for all entries
    let totalTokens = 0;
    for (const entry of longTermEntries) {
        totalTokens += estimateTokens(entry.content) + 4;
    }

    // 查询向量：优先用调用方传入的（同一次 embedding 复用给事件级召回）；
    // 没传时再自己算（记忆很少时省掉一次向量请求）。
    let queryEmbedding: number[] | null = null;
    if (queryEmbeddingOverride !== undefined) {
        queryEmbedding = queryEmbeddingOverride;
    } else {
        const wantsVector = config.vectorRecallEnabled !== false
            && (longTermEntries.length > 12 || totalTokens > budget / 2);
        if (wantsVector) {
            queryEmbedding = await resolveQueryEmbeddingForPrompt(currentContext, config);
        }
    }

    // 混合打分（关键词 + 向量 + 重要度 + 新鲜度 + 过期降权）+ 多样性选择（近似 DPP/MMR）+ 近重复去重
    const { selected, duplicatesSkipped } = selectMemoriesForPrompt(longTermEntries, {
        query: currentContext,
        queryEmbedding,
        budgetTokens: budget,
        now,
    });
    if (duplicatesSkipped > 0) {
        console.log(`[MemoryService] 混合检索：候选 ${longTermEntries.length} 条 → 选 ${selected.length} 条（去重 ${duplicatesSkipped} 条）`);
    }
    return selected;
}

export async function retrieveCoreMemoriesForPrompt(
    characterId: string,
    config: MemoryConfig,
): Promise<MemoryEntry[]> {
    const coreEntries = await loadMemoryEntriesByType(characterId, "core");
    if (coreEntries.length === 0) return [];

    const sorted = [...coreEntries].sort((a, b) => {
        const aActive = a.metadata?.active ? 1 : 0;
        const bActive = b.metadata?.active ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        const aDate = String(a.metadata?.eventDate ?? a.updatedAt ?? a.createdAt);
        const bDate = String(b.metadata?.eventDate ?? b.updatedAt ?? b.createdAt);
        return bDate.localeCompare(aDate);
    });

    return fillByBudget(sorted, config.coreMemoryTokenBudget);
}

/** Pick entries in order until token budget is exhausted. */
function fillByBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
    const result: MemoryEntry[] = [];
    let used = 0;
    for (const entry of entries) {
        const tokens = estimateTokens(entry.content) + 4;
        if (used + tokens > budget) break;
        result.push(entry);
        used += tokens;
    }
    return result;
}
