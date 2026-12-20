// lib/memory-ranking.ts
// 记忆检索打分：关键词 + 向量 混合打分 + 时间衰减 + 过期降权 + 多样性选择（DPP/MMR 近似）。
// 纯本地计算（向量本身由 embedding API 生成），不额外调用 LLM。

import type { MemoryEntry } from "./memory-types";
import { cosineSimilarity } from "./memory-embedding";
import { estimateTokens } from "./token-counter";

const DAY_MS = 24 * 60 * 60 * 1000;

export type MemoryScoreBreakdown = {
    /** 向量相似度（0~1），没有 queryEmbedding 或条目没有 embedding 时为 0（且不参与加权） */
    vector: number;
    /** 关键词重合度（0~1） */
    keyword: number;
    /** 重要度（0~1） */
    importance: number;
    /** 新鲜度（0.35~1） */
    recency: number;
    /** 过期/时效权重（1 或 0.2） */
    expiry: number;
    /** 最终得分 */
    final: number;
    hasVector: boolean;
};

export type MemoryScoreOptions = {
    query: string;
    queryEmbedding?: number[] | null;
    now?: number;
    /** 可选覆盖权重；缺省 vector .50 / keyword .25 / importance .10 / recency .15 */
    weights?: { vector: number; keyword: number; importance: number; recency: number };
};

const DEFAULT_WEIGHTS = { vector: 0.50, keyword: 0.25, importance: 0.10, recency: 0.15 };

/** 提取检索 token：拉丁词 + 中日韩二元组 */
export function memoryTokens(text: string): string[] {
    const lower = (text || "").toLowerCase();
    const words = lower.match(/[a-z0-9]+/g) || [];
    const cjk = lower.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]+/g) || [];
    const bigrams: string[] = [];
    for (const seg of cjk) {
        if (seg.length === 1) {
            bigrams.push(seg);
            continue;
        }
        for (let i = 0; i < seg.length - 1; i++) bigrams.push(seg.slice(i, i + 2));
    }
    return [...words, ...bigrams];
}

/** 关键词重合度：命中的 query token 占比（0~1） */
export function keywordScore(query: string, content: string): number {
    const qTokens = memoryTokens(query);
    if (qTokens.length === 0) return 0;
    const cSet = new Set(memoryTokens(content));
    if (cSet.size === 0) return 0;
    let hit = 0;
    for (const qt of qTokens) {
        if (cSet.has(qt)) {
            hit++;
            continue;
        }
        // 允许子串包含（长词 / 短词）
        for (const ct of cSet) {
            if (ct.includes(qt) || qt.includes(ct)) {
                hit++;
                break;
            }
        }
    }
    return hit / qTokens.length;
}

/** 两个文本的 token 集合 Jaccard 相似度（0~1），用于去重/多样性 */
export function textSimilarity(a: string, b: string): number {
    const aTokens = new Set(memoryTokens(a));
    const bTokens = new Set(memoryTokens(b));
    if (aTokens.size === 0 || bTokens.size === 0) return 0;
    let inter = 0;
    for (const token of aTokens) {
        if (bTokens.has(token)) inter++;
    }
    const union = aTokens.size + bTokens.size - inter;
    return union === 0 ? 0 : inter / union;
}

/** 记忆新鲜度：新记忆=1，按半衰期衰减，最低 0.35 */
export function recencyWeight(createdAt: string | undefined, now: number = Date.now(), halfLifeDays = 120): number {
    const t = createdAt ? new Date(createdAt).getTime() : NaN;
    if (!Number.isFinite(t)) return 0.6;
    const ageDays = Math.max(0, (now - t) / DAY_MS);
    const decayed = Math.pow(0.5, ageDays / halfLifeDays);
    return 0.35 + 0.65 * decayed;
}

/** 条目是否已过期（metadata.expiresAt 时间已过） */
export function isMemoryExpired(entry: MemoryEntry, now: number = Date.now()): boolean {
    const raw = entry.metadata?.expiresAt;
    if (typeof raw !== "string" || !raw.trim()) return false;
    const t = new Date(raw).getTime();
    // metadata.expiresAt 也可能是递增序号/标记，仅当能解析为日期时才判断
    if (!Number.isFinite(t)) return false;
    return now > t;
}

export function scoreMemoryEntry(entry: MemoryEntry, opts: MemoryScoreOptions): MemoryScoreBreakdown {
    const weights = opts.weights || DEFAULT_WEIGHTS;
    const hasVector = Boolean(opts.queryEmbedding && opts.queryEmbedding.length && entry.embedding && entry.embedding.length);
    const vector = hasVector ? Math.max(0, cosineSimilarity(opts.queryEmbedding!, entry.embedding!)) : 0;
    const keyword = opts.query?.trim() ? keywordScore(opts.query, entry.content || "") : 0;
    const importance = typeof entry.importance === "number" ? Math.max(0, Math.min(1, entry.importance)) : 0.5;
    const recency = recencyWeight(entry.createdAt, opts.now);
    const expiry = isMemoryExpired(entry, opts.now) ? 0.2 : 1;

    // 缺失的维度不参与加权（避免没有 embedding 的条目被无端扣分）
    let sum = 0;
    let weightSum = 0;
    if (hasVector) {
        sum += vector * weights.vector;
        weightSum += weights.vector;
    }
    const hasQuery = Boolean(opts.query?.trim());
    if (hasQuery) {
        sum += keyword * weights.keyword;
        weightSum += weights.keyword;
    }
    sum += importance * weights.importance;
    weightSum += weights.importance;
    sum += recency * weights.recency;
    weightSum += weights.recency;

    const base = weightSum > 0 ? sum / weightSum : 0;
    return {
        vector,
        keyword,
        importance,
        recency,
        expiry,
        final: base * expiry,
        hasVector,
    };
}

export type MemorySelectionOptions = {
    query: string;
    queryEmbedding?: number[] | null;
    /** token 预算（与旧逻辑一致，按每条 content 估算 + 4） */
    budgetTokens: number;
    /** 最多选几条（可选，防极端情况） */
    maxCount?: number;
    now?: number;
    /** 多样性权重 λ：1=只看相关性；0.75=默认（DPP 近似） */
    diversityLambda?: number;
    /** 文本相似度达到该值视为重复，直接跳过（0~1） */
    duplicateThreshold?: number;
};

export type MemorySelectionResult = {
    selected: MemoryEntry[];
    scores: Map<string, MemoryScoreBreakdown>;
    /** 因为和已选条目太像被去重的条数 */
    duplicatesSkipped: number;
    /** 总候选数 */
    candidateCount: number;
};

/**
 * 选出要注入 prompt 的长期记忆：
 * 混合打分（关键词 + 向量 + 重要度 + 新鲜度）→ 按 MMR/DPP 近似的多样性贪心选择 →
 * 近重复条目直接跳过 → 在 token 预算内填满。
 */
export function selectMemoriesForPrompt(
    entries: MemoryEntry[],
    opts: MemorySelectionOptions,
): MemorySelectionResult {
    const scores = new Map<string, MemoryScoreBreakdown>();
    if (entries.length === 0) {
        return { selected: [], scores, duplicatesSkipped: 0, candidateCount: 0 };
    }

    for (const entry of entries) {
        scores.set(entry.id, scoreMemoryEntry(entry, {
            query: opts.query,
            queryEmbedding: opts.queryEmbedding,
            now: opts.now,
        }));
    }

    const lambda = typeof opts.diversityLambda === "number" ? opts.diversityLambda : 0.75;
    const dupThreshold = typeof opts.duplicateThreshold === "number" ? opts.duplicateThreshold : 0.85;
    const maxCount = opts.maxCount && opts.maxCount > 0 ? opts.maxCount : entries.length;

    const remaining = [...entries];
    const selected: MemoryEntry[] = [];
    const selectedSet: MemoryEntry[] = [];
    let usedTokens = 0;
    let duplicatesSkipped = 0;

    while (remaining.length > 0 && selected.length < maxCount) {
        let bestIndex = -1;
        let bestAdjusted = -Infinity;
        let bestMaxSim = 0;

        for (let i = 0; i < remaining.length; i++) {
            const candidate = remaining[i];
            const score = scores.get(candidate.id)?.final ?? 0;
            let maxSim = 0;
            if (selectedSet.length > 0) {
                for (const picked of selectedSet) {
                    // 文本相似度 +（都带向量时）向量相似度，取较大者
                    let sim = textSimilarity(candidate.content || "", picked.content || "");
                    if (candidate.embedding?.length && picked.embedding?.length) {
                        const vs = cosineSimilarity(candidate.embedding, picked.embedding);
                        if (vs > sim) sim = vs;
                    }
                    if (sim > maxSim) maxSim = sim;
                }
            }
            // 重复的直接标为不可选
            if (selectedSet.length > 0 && maxSim >= dupThreshold) {
                continue;
            }
            const adjusted = lambda * score - (1 - lambda) * maxSim;
            if (adjusted > bestAdjusted) {
                bestAdjusted = adjusted;
                bestIndex = i;
                bestMaxSim = maxSim;
            }
        }

        if (bestIndex < 0) break;

        const candidate = remaining[bestIndex];
        // 当前最优候选已经是重复的（被全部跳过的情况下走到这里会拿到别的）；这里再确认一次
        if (selectedSet.length > 0 && bestMaxSim >= dupThreshold) {
            remaining.splice(bestIndex, 1);
            duplicatesSkipped++;
            continue;
        }

        const tokens = estimateTokens(candidate.content || "") + 4;
        if (usedTokens + tokens > opts.budgetTokens) {
            // 预算不够：把它拿掉，看后面更小的条目能不能塞进来
            remaining.splice(bestIndex, 1);
            if (usedTokens >= opts.budgetTokens) break;
            continue;
        }

        selected.push(candidate);
        selectedSet.push(candidate);
        usedTokens += tokens;
        remaining.splice(bestIndex, 1);
    }

    // 被跳过（重复）的计数：剩下的条目里与已选重复的数量
    if (duplicatesSkipped === 0 && remaining.length > 0) {
        for (const candidate of remaining) {
            const isDup = selectedSet.some(picked => textSimilarity(candidate.content || "", picked.content || "") >= dupThreshold);
            if (isDup) duplicatesSkipped++;
        }
    }

    // 输出按时间升序（与旧注入顺序保持一致：从早到晚）
    selected.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

    return { selected, scores, duplicatesSkipped, candidateCount: entries.length };
}
