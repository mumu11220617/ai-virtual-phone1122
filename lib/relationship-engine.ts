// lib/relationship-engine.ts
// 「关系成长档案」核心逻辑：解析并执行 [[ACTION:RELATION | ...]] 指令、
// 与婚嫁档案联动（结婚后自动升级阶段并建议称呼）。

import {
    loadRelationshipProfile,
    createEmptyRelationshipProfile,
    saveRelationshipProfile,
    dispatchRelationshipUpdated,
} from "./relationship-storage";
import type {
    RelationshipProfile,
    RelationshipStage,
    RelationshipStageId,
    RelationshipMilestone,
    RelationshipCallVariant,
    RelationshipInsight,
} from "./relationship-types";
import type { WeddingRecord } from "./wedding-types";

export const RELATIONSHIP_STAGES: RelationshipStage[] = [
    { id: "stranger", label: "初识", hint: "刚认识，还带着客气和距离" },
    { id: "acquaintance", label: "熟络", hint: "聊得来，像朋友一样自然" },
    { id: "close", label: "亲密", hint: "关系很好，会互相惦记" },
    { id: "ambiguous", label: "暧昧", hint: "互相心动，还在试探" },
    { id: "lover", label: "恋人", hint: "已经在一起了，亲昵自然" },
    { id: "partner", label: "伴侣", hint: "稳定的伴侣关系，可能已经同居" },
    { id: "spouse", label: "已婚", hint: "已经结婚，是夫妻" },
    { id: "custom", label: "自定义", hint: "" },
];

const STAGE_ORDER: RelationshipStageId[] = [
    "stranger", "acquaintance", "close", "ambiguous", "lover", "partner", "spouse",
];

const STAGE_ALIASES: Array<{ stage: RelationshipStageId; words: string[] }> = [
    { stage: "stranger", words: ["初识", "陌生", "刚认识", "不认识", "stranger"] },
    { stage: "acquaintance", words: ["熟络", "朋友", "普通朋友", "认识", "acquaintance"] },
    { stage: "close", words: ["亲密", "关系好", "很好", "close"] },
    { stage: "ambiguous", words: ["暧昧", "心动", "试探", "ambiguous"] },
    { stage: "lover", words: ["恋人", "恋爱", "情侣", "在一起", "交往", "同居", "lover"] },
    { stage: "partner", words: ["伴侣", "稳定伴侣", "partner"] },
    { stage: "spouse", words: ["已婚", "结婚", "夫妻", "老公", "老婆", "spouse", "married"] },
];

export const RELATIONSHIP_COMMAND_GUIDE = `可用指令（写在回复末尾，系统自动解析并从正文剥掉；<…> 处填你自己的实际内容）：
[[ACTION:RELATION | 称呼 | <你对 user 的称呼>]]
[[ACTION:RELATION | 场合称呼 | <场合> | <称呼>]]
[[ACTION:RELATION | 用户称呼 | <user 对你的称呼>]]
[[ACTION:RELATION | 阶段 | <初识/熟络/亲密/暧昧/恋人/伴侣/已婚>]]
[[ACTION:RELATION | 里程碑 | <YYYY-MM-DD> | <事件>]]
[[ACTION:RELATION | 备注 | <一句话现状>]]
[[ACTION:RELATION | 记住 | <类别> | <具体内容>]]
[[ACTION:RELATION | 忘记 | <关键词>]]
说明：只在 user 明确希望、或你们的关系 / 你对她的了解确有新进展时更新；内容必须来自真实对话和相处中的观察，不要编造；更新后本轮起就按新档案说话。`;

export const RELATIONSHIP_INSIGHT_KINDS = ["喜欢", "讨厌", "习惯", "性格", "心愿", "说过的话", "重要", "其他"] as const;

const INSIGHT_KIND_ALIASES: Array<{ kind: string; words: string[] }> = [
    { kind: "喜欢", words: ["喜欢", "爱好", "喜好", "爱吃", "爱喝", "偏好", "喜欢的东西"] },
    { kind: "讨厌", words: ["讨厌", "不吃", "不喜欢", "忌口", "雷点", "过敏", "雷"] },
    { kind: "习惯", words: ["习惯", "小习惯", "作息", "口头禅"] },
    { kind: "性格", words: ["性格", "脾气", "小脾气", "发现", "真实", "另一面"] },
    { kind: "心愿", words: ["心愿", "愿望", "想去", "想买", "梦想", "打算"] },
    { kind: "说过的话", words: ["说过的话", "话语", "说过", "原话", "一句"] },
    { kind: "重要", words: ["重要", "生日", "纪念日", "忌日", "家人", "身体"] },
];

export function normalizeInsightKind(raw: string): string {
    const text = (raw || "").trim();
    if (!text) return "其他";
    if ((RELATIONSHIP_INSIGHT_KINDS as readonly string[]).includes(text)) return text;
    for (const entry of INSIGHT_KIND_ALIASES) {
        if (entry.words.some(word => text.includes(word))) return entry.kind;
    }
    return "其他";
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type RelationshipCommandContext = {
    characterId: string;
    characterName?: string;
    userName?: string;
};

function newId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

export function todayIsoRelation(now: Date = new Date()): string {
    return formatIsoDate(now);
}

export function getStageRank(stage: RelationshipStageId): number {
    const idx = STAGE_ORDER.indexOf(stage);
    return idx < 0 ? 0 : idx;
}

export function getRelationshipStageLabel(profile: RelationshipProfile | null | undefined): string {
    if (!profile) return "初识";
    if (profile.stage === "custom") return profile.stageLabel?.trim() || "自定义";
    return RELATIONSHIP_STAGES.find(stage => stage.id === profile.stage)?.label || "初识";
}

export function getRelationshipStageHint(profile: RelationshipProfile | null | undefined): string {
    if (!profile) return "";
    if (profile.stage === "custom") return "";
    return RELATIONSHIP_STAGES.find(stage => stage.id === profile.stage)?.hint || "";
}

export function resolveRelationshipStage(input: string): { stage: RelationshipStageId; label?: string } | null {
    const text = (input || "").trim().toLowerCase();
    if (!text) return null;
    for (const entry of STAGE_ALIASES) {
        if (entry.words.some(word => text === word.toLowerCase() || text.includes(word.toLowerCase()))) {
            return { stage: entry.stage };
        }
    }
    // 不是已知阶段 → 当作自定义阶段名
    return { stage: "custom", label: input.trim().slice(0, 16) };
}

export function formatRelationshipMilestones(milestones?: RelationshipMilestone[] | null): string {
    if (!milestones || milestones.length === 0) return "";
    return [...milestones]
        .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
        .map(item => `${item.date ? item.date + " " : ""}${item.label}`)
        .join("；");
}

/** 认识天数：优先 since，其次档案创建时间 */
export function getRelationshipDays(profile: RelationshipProfile | null | undefined, now: Date = new Date()): number | null {
    if (!profile) return null;
    const start = profile.since && DATE_RE.test(profile.since)
        ? new Date(profile.since + "T00:00:00")
        : new Date(profile.createdAt);
    if (Number.isNaN(start.getTime())) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const days = Math.floor((today.getTime() - startDay.getTime()) / (24 * 60 * 60 * 1000));
    return Math.max(0, days);
}

function cloneProfile(profile: RelationshipProfile): RelationshipProfile {
    return {
        ...profile,
        milestones: (profile.milestones || []).map(item => ({ ...item })),
        callVariants: (profile.callVariants || []).map(item => ({ ...item })),
        insights: (profile.insights || []).map(item => ({ ...item })),
    };
}

const MAX_INSIGHTS = 60;

function normalizeInsightText(text: string): string {
    return text.replace(/\s+/g, "").replace(/[，。,.！!？?；;]/g, "");
}

/** 返回 false 表示重复/无效，没有新增 */
function addInsight(profile: RelationshipProfile, kindRaw: string, contentRaw: string, date: string): boolean {
    const content = contentRaw.trim().replace(/\s+/g, " ").slice(0, 120);
    if (!content) return false;
    const kind = normalizeInsightKind(kindRaw);
    const insights = profile.insights || [];
    const target = normalizeInsightText(content);
    const duplicated = insights.some(item => {
        if (item.kind !== kind) return false;
        const existing = normalizeInsightText(item.content);
        return existing === target || existing.includes(target) || target.includes(existing);
    });
    if (duplicated) return false;
    insights.push({
        id: newId("ins"),
        kind,
        content,
        date: date || todayIsoRelation(),
        createdAt: Date.now(),
    });
    if (insights.length > MAX_INSIGHTS) {
        const protectImportant = insights.filter(item => item.kind === "重要" || item.pinned);
        const rest = insights.filter(item => item.kind !== "重要" && !item.pinned)
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, Math.max(0, MAX_INSIGHTS - protectImportant.length));
        profile.insights = [...protectImportant, ...rest].sort((a, b) => a.createdAt - b.createdAt);
    } else {
        profile.insights = insights;
    }
    return true;
}

function removeInsightsByKeyword(profile: RelationshipProfile, keywordRaw: string): boolean {
    const keyword = normalizeInsightText(keywordRaw);
    if (!keyword) return false;
    const insights = profile.insights || [];
    const next = insights.filter(item => !normalizeInsightText(item.content).includes(keyword));
    if (next.length === insights.length) return false;
    profile.insights = next;
    return true;
}

/** 选出一批要注入提示词的「了解」：置顶 / 重要 / 讨厌 全保留，其余按最近记的补到上限 */
export function selectInsightsForPrompt(profile: RelationshipProfile, limit = 40): RelationshipInsight[] {
    const insights = [...(profile.insights || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const always = insights.filter(item => item.pinned || item.kind === "重要" || item.kind === "讨厌");
    const rest = insights.filter(item => !item.pinned && item.kind !== "重要" && item.kind !== "讨厌");
    const selected = [...always, ...rest.slice(0, Math.max(0, limit - always.length))];
    return selected.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

function upsertMilestone(profile: RelationshipProfile, date: string, label: string): boolean {
    const cleanLabel = label.trim().slice(0, 60);
    if (!cleanLabel) return false;
    const exists = profile.milestones.some(item => item.label === cleanLabel && item.date === date);
    if (exists) return false;
    profile.milestones.push({ id: newId("ms"), date, label: cleanLabel });
    profile.milestones.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    return true;
}

function upsertVariant(profile: RelationshipProfile, scene: string, name: string): boolean {
    const cleanScene = scene.trim().slice(0, 20);
    const cleanName = name.trim().slice(0, 20);
    if (!cleanName) return false;
    const variants = profile.callVariants || [];
    const idx = variants.findIndex(item => item.scene === cleanScene);
    if (idx >= 0) {
        variants[idx] = { ...variants[idx], name: cleanName };
    } else {
        variants.push({ id: newId("call"), scene: cleanScene || "平时", name: cleanName });
    }
    profile.callVariants = variants.slice(0, 8);
    return true;
}

/**
 * 执行一条 RELATION 指令。body 是 `ACTION:RELATION |` 后面的部分：
 * 「动作 | 参数1 | 参数2 | ...」
 */
export async function executeRelationCommand(body: string, ctx: RelationshipCommandContext): Promise<boolean> {
    const parts = body.split(/[|｜]/).map(part => part.trim());
    const action = parts[0];
    const args = parts.slice(1);
    if (!action) return false;

    const existing = loadRelationshipProfile(ctx.characterId);
    const profile = existing ? cloneProfile(existing) : createEmptyRelationshipProfile(ctx.characterId);
    const today = todayIsoRelation();
    let changed = false;

    switch (action) {
        case "称呼": {
            const name = (args[0] || "").trim().slice(0, 20);
            if (!name) return false;
            profile.callUser = name;
            changed = true;
            break;
        }
        case "场合称呼": {
            const scene = (args[0] || "").trim();
            const name = (args[1] || "").trim();
            if (!name) return false;
            changed = upsertVariant(profile, scene, name);
            break;
        }
        case "删除场合称呼": {
            const scene = (args[0] || "").trim();
            const variants = profile.callVariants || [];
            const next = variants.filter(item => item.scene !== scene);
            if (next.length === variants.length) return false;
            profile.callVariants = next;
            changed = true;
            break;
        }
        case "用户称呼": {
            const name = (args[0] || "").trim().slice(0, 20);
            if (!name) return false;
            profile.callChar = name;
            changed = true;
            break;
        }
        case "阶段": {
            const input = args.join(" ").trim();
            if (!input) return false;
            const resolved = resolveRelationshipStage(input);
            if (!resolved) return false;
            profile.stage = resolved.stage;
            profile.stageLabel = resolved.stage === "custom" ? resolved.label : undefined;
            changed = true;
            break;
        }
        case "里程碑": {
            let date = today;
            let labelArgs = args;
            if (args[0] && DATE_RE.test(args[0])) {
                date = args[0];
                labelArgs = args.slice(1);
            }
            const label = labelArgs.join(" ").trim();
            if (!label) return false;
            changed = upsertMilestone(profile, date, label);
            break;
        }
        case "备注": {
            const note = args.join(" ").trim().slice(0, 120);
            if (!note) return false;
            profile.note = note;
            changed = true;
            break;
        }
        case "记住": {
            // 记住 | 类别 | 内容
            const kindRaw = args[0] || "";
            const content = args.slice(1).join(" ").trim();
            if (!content) return false;
            changed = addInsight(profile, kindRaw, content, today);
            break;
        }
        case "忘记": {
            const keyword = args.join(" ").trim();
            if (!keyword) return false;
            changed = removeInsightsByKeyword(profile, keyword);
            break;
        }
        case "认识日期": {
            const date = (args[0] || "").trim();
            if (!DATE_RE.test(date)) return false;
            profile.since = date;
            changed = true;
            break;
        }
        default:
            return false;
    }

    if (!changed) return false;
    profile.updatedBy = "character";
    saveRelationshipProfile(profile);
    dispatchRelationshipUpdated();
    return true;
}

/**
 * 与婚嫁档案联动：领证/结婚后自动把关系阶段升到「已婚」、补里程碑；
 * 如果还没有称呼，默认给一个「老婆」（用户可随时修改）。
 * 只升不降，不覆盖用户/角色已填的内容。
 */
export function syncRelationshipFromWedding(record: WeddingRecord): boolean {
    if (record.status !== "licensed" && record.status !== "married") return false;

    const existing = loadRelationshipProfile(record.charId);
    const profile = existing ? cloneProfile(existing) : createEmptyRelationshipProfile(record.charId);
    let changed = false;

    if (getStageRank(profile.stage) < getStageRank("spouse")) {
        profile.stage = "spouse";
        profile.stageLabel = undefined;
        changed = true;
    }
    if (!profile.callUser) {
        profile.callUser = "老婆";
        changed = true;
    }
    if (!profile.note) {
        profile.note = "已经结婚了";
        changed = true;
    }
    if (!profile.since) {
        const startDate = formatIsoDate(new Date(record.createdAt || Date.now()));
        profile.since = startDate;
        changed = true;
    }

    if (record.licenseDate) {
        if (upsertMilestone(profile, record.licenseDate, "领证")) changed = true;
    }
    if (record.status === "married") {
        const ceremonyDate = record.ceremonyDate || record.weddingDate || todayIsoRelation();
        if (upsertMilestone(profile, ceremonyDate, "结婚")) changed = true;
    }

    if (!changed) return false;
    profile.updatedBy = "wedding";
    saveRelationshipProfile(profile);
    dispatchRelationshipUpdated();
    return true;
}
