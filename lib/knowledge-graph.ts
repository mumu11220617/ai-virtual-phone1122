// lib/knowledge-graph.ts
// 认知图谱 · 实体三元组：从长期记忆里抽取「主体 | 关系 | 客体」知识三元组，
// 建一张轻量知识网络；聊天时如果提到某个实体名，就按实体桥接把相关关系带进 prompt。
// 抽取复用记忆总结的辅助 API（每 N 条新长期记忆触发一次）。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadMemoryConfig, loadMemoryEntriesByType } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { DEFAULT_TRIPLE_PROMPT } from "./memory-types";
import type { MemoryEntry } from "./memory-types";

export const KNOWLEDGE_GRAPH_STORAGE_KEY = "ai_phone_knowledge_graph_v1";
registerKvMigration(KNOWLEDGE_GRAPH_STORAGE_KEY);

export type KnowledgeTriple = {
    id: string;
    characterId: string;
    subject: string;
    relation: string;
    object: string;
    createdAt: number;
    updatedAt: number;
};

type KnowledgeGraphStore = {
    triples: KnowledgeTriple[];
    lastExtractedAtByCharacter: Record<string, string>;
};

const MAX_TRIPLES_PER_CHARACTER = 200;
const MAX_EXISTING_IN_PROMPT = 60;
const STOPLIST_ENTITIES = new Set(["用户", "我", "你", "她", "他", "TA", "ta", "对方", "角色", "自己", "大家", "主人"]);

function loadStore(): KnowledgeGraphStore {
    if (typeof window === "undefined") return { triples: [], lastExtractedAtByCharacter: {} };
    try {
        const raw = kvGet(KNOWLEDGE_GRAPH_STORAGE_KEY);
        if (!raw) return { triples: [], lastExtractedAtByCharacter: {} };
        const parsed = JSON.parse(raw) as Partial<KnowledgeGraphStore>;
        return {
            triples: Array.isArray(parsed.triples) ? parsed.triples : [],
            lastExtractedAtByCharacter: parsed.lastExtractedAtByCharacter && typeof parsed.lastExtractedAtByCharacter === "object"
                ? parsed.lastExtractedAtByCharacter
                : {},
        };
    } catch {
        return { triples: [], lastExtractedAtByCharacter: {} };
    }
}

function saveStore(store: KnowledgeGraphStore): void {
    if (typeof window === "undefined") return;
    kvSet(KNOWLEDGE_GRAPH_STORAGE_KEY, JSON.stringify(store));
}

export function loadTriples(characterId: string): KnowledgeTriple[] {
    return loadStore().triples.filter(triple => triple.characterId === characterId);
}

export function getLastTripleExtractedAt(characterId: string): string | null {
    return loadStore().lastExtractedAtByCharacter[characterId] || null;
}

function normalizeSpaces(text: string): string {
    return String(text || "").replace(/\s+/g, " ").trim();
}

function tripleKey(subject: string, relation: string, object: string): string {
    return `${subject.replace(/\s+/g, "")}|${relation.replace(/\s+/g, "")}|${object.replace(/\s+/g, "")}`.toLowerCase();
}

/** 解析三元组输出：每行「主体 | 关系 | 客体」（也接受 ｜ 分隔） */
export function parseTripleLines(raw: string): Array<{ subject: string; relation: string; object: string }> {
    const out: Array<{ subject: string; relation: string; object: string }> = [];
    const seen = new Set<string>();
    for (const line of String(raw || "").split(/\r?\n/)) {
        let text = line.trim();
        if (!text) continue;
        text = text.replace(/^[-*•·]\s*/, "").replace(/^\d+[.、)]\s*/, "");
        const parts = text.split(/[|｜]/).map(part => normalizeSpaces(part));
        if (parts.length < 3) continue;
        const subject = parts[0].slice(0, 30);
        const relation = parts[1].slice(0, 30);
        const object = parts.slice(2).join(" ").slice(0, 60);
        if (!subject || !relation || !object) continue;
        if (subject.length < 1 || relation.length < 1) continue;
        const key = tripleKey(subject, relation, object);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ subject, relation, object });
        if (out.length >= 10) break;
    }
    return out;
}

export type TripleExtractionResult = { success: boolean; error?: string; count?: number };

export async function runTripleExtraction(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<TripleExtractionResult> {
    const config = loadMemoryConfig();
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置记忆总结 API（请在绑定配置 → 辅助API绑定中设置）" };
    }

    const allLongTerm = await loadMemoryEntriesByType(characterId, "long_term");
    if (allLongTerm.length === 0) {
        return { success: false, error: "没有可用于抽取三元组的长期记忆" };
    }

    const lastAt = options?.force ? undefined : (getLastTripleExtractedAt(characterId) ?? undefined);
    let fresh = lastAt ? allLongTerm.filter(entry => entry.createdAt > lastAt) : allLongTerm.slice();
    if (fresh.length === 0) fresh = allLongTerm.slice(-30);
    const recent = [...fresh]
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
        .slice(-30);

    const existing = loadTriples(characterId);
    const memoriesText = recent.map(entry => `- ${entry.content}`).join("\n");
    const triplesText = existing.length > 0
        ? existing.slice(-MAX_EXISTING_IN_PROMPT).map(triple => `- ${triple.subject} | ${triple.relation} | ${triple.object}`).join("\n")
        : "（暂无）";

    const promptTemplate = config.triplePrompt?.trim() || DEFAULT_TRIPLE_PROMPT;
    const prompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{memories\}\}/gi, memoriesText)
        .replace(/\{\{triples\}\}/gi, triplesText);

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.2, label: `知识图谱·${characterName}` },
    );
    if (!result.content) {
        return { success: false, error: result.error || "三元组抽取返回了空内容" };
    }
    if (result.wasTruncated) {
        return { success: false, error: "三元组抽取结果疑似被截断，已取消入库" };
    }

    const parsed = parseTripleLines(result.content);
    const now = Date.now();
    const existingKeys = new Set(existing.map(triple => tripleKey(triple.subject, triple.relation, triple.object)));
    const fresh4: KnowledgeTriple[] = [];
    for (const item of parsed) {
        const key = tripleKey(item.subject, item.relation, item.object);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        fresh4.push({
            id: `triple_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            characterId,
            subject: item.subject,
            relation: item.relation,
            object: item.object,
            createdAt: now,
            updatedAt: now,
        });
    }

    const store = loadStore();
    const latestTs = recent[recent.length - 1]?.createdAt || new Date(now).toISOString();
    store.lastExtractedAtByCharacter[characterId] = latestTs;

    if (fresh4.length > 0) {
        store.triples.push(...fresh4);
        // 每角色最多 200 条：超出删最旧的
        const mine = store.triples.filter(triple => triple.characterId === characterId)
            .sort((a, b) => a.createdAt - b.createdAt);
        if (mine.length > MAX_TRIPLES_PER_CHARACTER) {
            const dropIds = new Set(mine.slice(0, mine.length - MAX_TRIPLES_PER_CHARACTER).map(triple => triple.id));
            store.triples = store.triples.filter(triple => !dropIds.has(triple.id));
        }
    }
    saveStore(store);
    if (fresh4.length > 0) {
        console.log(`[KnowledgeGraph] 抽取 ${fresh4.length} 条三元组（候选 ${parsed.length} 条）`);
    }
    return { success: true, count: fresh4.length };
}

const tripleRunningSet = new Set<string>();

export async function maybeRunTripleExtraction(characterId: string, characterName: string): Promise<void> {
    const config = loadMemoryConfig();
    if (config.autoBuildTripleEnabled === false) return;
    if (tripleRunningSet.has(characterId)) return;

    const interval = Math.max(1, Math.round(config.tripleSummaryInterval || 5));
    try {
        const all = await loadMemoryEntriesByType(characterId, "long_term");
        if (all.length === 0) return;
        const lastAt = getLastTripleExtractedAt(characterId);
        const pending = lastAt ? all.filter(entry => entry.createdAt > lastAt) : all;
        if (pending.length < interval) return;
        tripleRunningSet.add(characterId);
        const result = await runTripleExtraction(characterId, characterName);
        if (!result.success) {
            console.warn("[KnowledgeGraph] Auto extraction failed:", result.error);
        }
    } catch (err) {
        console.warn("[KnowledgeGraph] Auto extraction error:", err);
    } finally {
        tripleRunningSet.delete(characterId);
    }
}

/**
 * 实体桥接：当前上下文里提到某个实体名（人或地点等）时，
 * 把这些实体相关的三元组带进 prompt。
 */
export function buildEntityBridgeBlock(characterId: string, queryText: string, limit = 6): string {
    const text = (queryText || "").trim();
    if (!text) return "";
    const triples = loadTriples(characterId);
    if (triples.length === 0) return "";

    const matched: KnowledgeTriple[] = [];
    const seen = new Set<string>();
    for (const triple of triples) {
        const subjectHit = triple.subject.length >= 2
            && !STOPLIST_ENTITIES.has(triple.subject)
            && text.includes(triple.subject);
        const objectHit = triple.object.length >= 2
            && !STOPLIST_ENTITIES.has(triple.object)
            && text.includes(triple.object);
        if (!subjectHit && !objectHit) continue;
        const key = triple.id;
        if (seen.has(key)) continue;
        seen.add(key);
        matched.push(triple);
        if (matched.length >= limit) break;
    }
    if (matched.length === 0) return "";

    const lines = [
        "【你记得的实体关系】（从你说过的事里整理出的知识网络；和当前话题相关就自然用上，别生硬列举）",
        ...matched.map(triple => `- ${triple.subject} — ${triple.relation} → ${triple.object}`),
    ];
    return lines.join("\n");
}
