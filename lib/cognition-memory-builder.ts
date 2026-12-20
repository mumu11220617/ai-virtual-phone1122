// lib/cognition-memory-builder.ts
// L1 认知层：把长期记忆（L0）沉淀成「角色对用户的认知 / 长期印象」。
// 定期运行（每 N 条长期记忆），把已有认知 + 新的长期记忆交给辅助 API，输出更新后的认知清单，
// 以 memory entry（type = "cognition"）存进同一张 memories 表；不参与长期记忆的检索竞争，
// 单独注入 prompt 作为「潜意识底色」。

import type { MemoryEntry } from "./memory-types";
import { DEFAULT_COGNITION_PROMPT } from "./memory-types";
import {
    loadMemoryConfig,
    loadMemoryEntriesByType,
    saveMemoryEntry,
    deleteMemoryEntries,
    getCognitionCounter,
    resetCognitionCounter,
    getLastCognitionSummarizedTimestamp,
    setLastCognitionSummarizedTimestamp,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { loadRelationshipProfile } from "./relationship-storage";
import { simpleLLMCall } from "./api-helpers";
import { textSimilarity } from "./memory-ranking";

const cognitionBuildingSet = new Set<string>();

/** 解析认知沉淀结果：每行一条，去掉列表符号/编号/引号，去重，限制条数与长度 */
export function parseCognitionLines(raw: string): string[] {
    const items: string[] = [];
    for (const line of String(raw || "").split(/\r?\n/)) {
        let text = line.trim();
        if (!text) continue;
        text = text.replace(/^[-*•·]\s*/, "").replace(/^\d+[.、)]\s*/, "");
        text = text.replace(/^["“「『]|["”」』]$/g, "").trim();
        if (text.length < 4 || text.length > 100) continue;
        if (/^(认知清单|清单|认知|以下|Good|OK)[:：]?$/i.test(text)) continue;
        const normalized = text.replace(/\s+/g, "");
        const duplicated = items.some(existing => {
            const a = existing.replace(/\s+/g, "");
            return a === normalized || textSimilarity(existing, text) >= 0.85;
        });
        if (duplicated) continue;
        items.push(text);
        if (items.length >= 12) break;
    }
    return items;
}

export type CognitionPipelineResult = {
    success: boolean;
    error?: string;
    count?: number;
};

export async function runCognitionPipeline(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<CognitionPipelineResult> {
    const config = loadMemoryConfig();
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置记忆总结 API（请在绑定配置 → 辅助API绑定中设置）" };
    }

    const allLongTerm = await loadMemoryEntriesByType(characterId, "long_term");
    if (allLongTerm.length === 0) {
        return { success: false, error: "没有可用于沉淀认知的长期记忆" };
    }

    const existing = await loadMemoryEntriesByType(characterId, "cognition");

    // 新长期记忆：上次认知沉淀之后的；没有就取最近 30 条
    const afterTimestamp = options?.force ? undefined : (getLastCognitionSummarizedTimestamp(characterId) ?? undefined);
    let fresh = afterTimestamp
        ? allLongTerm.filter(entry => entry.createdAt > afterTimestamp)
        : allLongTerm.slice();
    if (fresh.length === 0) fresh = allLongTerm.slice(-30);
    const recent = [...fresh]
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
        .slice(-40);

    const memoriesText = recent.map(entry => `- ${entry.content}`).join("\n");
    const cognitionsText = existing.length > 0
        ? existing.map(entry => `- ${entry.content}`).join("\n")
        : "（暂无）";

    const promptTemplate = config.cognitionPrompt?.trim() || DEFAULT_COGNITION_PROMPT;
    const prompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{memories\}\}/gi, memoriesText)
        .replace(/\{\{cognitions\}\}/gi, cognitionsText);

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.4, label: `认知沉淀·${characterName}` },
    );

    if (!result.content) {
        return { success: false, error: result.error || "认知沉淀返回了空内容" };
    }
    if (result.wasTruncated) {
        return { success: false, error: "认知沉淀结果疑似被截断，已取消入库，请稍后重试或提高模型输出上限" };
    }

    const items = parseCognitionLines(result.content);
    if (items.length === 0) {
        return { success: false, error: "认知沉淀没有解析出有效条目" };
    }

    // 替换旧认知（保留最新一份清单）
    if (existing.length > 0) {
        await deleteMemoryEntries(existing.map(entry => entry.id));
    }

    const now = new Date().toISOString();
    const latestTs = recent[recent.length - 1]?.createdAt || now;
    for (let i = 0; i < items.length; i++) {
        const entry: MemoryEntry = {
            id: `mem_cog_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 8)}`,
            characterId,
            sourceApp: "chat",
            type: "cognition",
            content: items[i],
            importance: 0.9,
            createdAt: now,
            updatedAt: now,
            metadata: {
                origin: "distilled",
                distilledAt: now,
                basedOnLongTerm: recent.length,
            },
        };
        await saveMemoryEntry(entry);
    }

    setLastCognitionSummarizedTimestamp(characterId, latestTs);
    resetCognitionCounter(characterId);

    console.log(`[CognitionMemory] 沉淀 ${items.length} 条认知（基于 ${recent.length} 条长期记忆）`);
    return { success: true, count: items.length };
}

export async function maybeRunCognitionPipeline(
    characterId: string,
    characterName: string,
): Promise<void> {
    const config = loadMemoryConfig();
    if (config.autoBuildCognitionEnabled === false) return;

    const interval = Math.max(1, Math.round(config.cognitionSummaryInterval || 5));
    const counter = getCognitionCounter(characterId);
    if (counter < interval) return;

    if (cognitionBuildingSet.has(characterId)) return;
    cognitionBuildingSet.add(characterId);
    try {
        const result = await runCognitionPipeline(characterId, characterName);
        if (!result.success) {
            console.warn("[CognitionMemory] Auto distill failed:", result.error);
        }
    } catch (err) {
        console.warn("[CognitionMemory] Auto distill error:", err);
    } finally {
        cognitionBuildingSet.delete(characterId);
    }
}

/** 取出要注入 prompt 的认知条目（按更新时间/创建时间排序，受 token 预算限制） */
export async function retrieveCognitionsForPrompt(
    characterId: string,
    config: { cognitionTokenBudget?: number },
): Promise<MemoryEntry[]> {
    try {
        const entries = await loadMemoryEntriesByType(characterId, "cognition");
        if (entries.length === 0) return [];
        const sorted = [...entries].sort((a, b) => {
            const aTime = String(a.updatedAt || a.createdAt || "");
            const bTime = String(b.updatedAt || b.createdAt || "");
            return bTime.localeCompare(aTime);
        });
        const budget = Math.max(200, config.cognitionTokenBudget || 3000);
        // 估算：CJK ~1.5 字/token
        const result: MemoryEntry[] = [];
        let used = 0;
        for (const entry of sorted) {
            const tokens = Math.ceil((entry.content || "").length / 1.5) + 4;
            if (result.length > 0 && used + tokens > budget) break;
            result.push(entry);
            used += tokens;
        }
        return result.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    } catch {
        return [];
    }
}

/** 认知里提到用户该用什么称呼：优先用「关系档案」里角色对 user 的称呼（会随关系变化），否则用 user 名字 */
export function resolveCognitionDisplayTerm(
    characterId: string | undefined,
    userName: string,
): string {
    const name = (userName || "").trim() || "用户";
    if (!characterId) return name;
    try {
        const profile = loadRelationshipProfile(characterId);
        const callUser = profile?.callUser?.trim();
        return callUser || name;
    } catch {
        return name;
    }
}

/**
 * 把认知原文里的占位符渲染成人称：
 * 新产生的认知写 {{user}}；旧数据里的「TA」也一并兼容替换。
 */
export function applyCognitionNames(text: string, displayTerm: string): string {
    let out = String(text || "");
    if (!displayTerm) return out;
    out = out.replace(/\{\{\s*user\s*\}\}/gi, displayTerm);
    out = out.replace(/(^|[^A-Za-z])TA(?![A-Za-z])/g, (_match, prefix: string) => `${prefix}${displayTerm}`);
    return out;
}

/** 记忆库等界面展示认知时用：把 {{user}} / TA 渲染成当前称呼 */
export function renderCognitionDisplay(content: string, characterId: string | undefined, userName: string): string {
    return applyCognitionNames(content, resolveCognitionDisplayTerm(characterId, userName));
}

/** 把认知条目格式化成注入 prompt 的系统段落 */
export function formatCognitionBlock(
    entries: MemoryEntry[],
    characterName: string,
    userName: string,
    characterId?: string,
): string {
    if (entries.length === 0) return "";
    const displayTerm = resolveCognitionDisplayTerm(characterId, userName);
    const lines: string[] = [
        `【你对 ${displayTerm} 的认知 · 潜意识底色】（${characterName} 自己长期相处沉淀下来的理解，不是 ${displayTerm} 自述的模板；下面提到的「${displayTerm}」都是 user 本人，不是你自己）`,
        ...entries.map(entry => `- ${applyCognitionNames(entry.content || "", displayTerm)}`),
        "使用方式：这些认知会自然影响你怎么看她、怎么接话、主动程度和情感距离——别生硬念出来，也别说「根据认知/记录」；随着相处，它们会慢慢更新。",
    ];
    return lines.join("\n");
}
